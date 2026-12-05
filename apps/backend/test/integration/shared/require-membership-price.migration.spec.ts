import { randomUUID } from 'node:crypto';

import { DataSource, type QueryRunner } from 'typeorm';

import { validateEnvironment } from '@src/config/env.validation';
import { MIGRATIONS } from '@src/shared/infrastructure/persistence/migrations';
import { RequireMembershipPrice1765108800000 } from '@src/shared/infrastructure/persistence/migrations/1765108800000-require-membership-price';
import { dataSourceOptions } from '@src/shared/infrastructure/persistence/typeorm-options';
import { TEST_PRICING } from '@test/support/join-circle.fixture';
import { seededPrice } from '@test/support/seed-membership-price';
import { TEST_ENV } from '@test/setup-env';

/**
 * El precio congelado obligatorio (COPAYNI-131) contra PostgreSQL real.
 *
 * Lo que hay que demostrar son tres cosas, y la del medio es la que importa:
 *
 * 1. Sobre datos sanos, la migración pasa y la columna queda obligatoria.
 * 2. Con una membresía sin precio, **se niega y dice cuántas son**, en lugar de rellenarla con los
 *    parámetros de hoy. Rellenar sería recotizar en silencio, que es justo lo que este issue
 *    cierra, solo que ya irreversible.
 * 3. El literal JSON `null` tampoco pasa: `NOT NULL` no lo impide y llegaría a la aplicación como
 *    ausencia de precio.
 *
 * Esquema propio, como las demás pruebas de migración: revertir e imponer `NOT NULL` toma candados
 * exclusivos sobre `circle_memberships` que bloquearían a los demás archivos de la suite.
 */
describe('El precio congelado deja de poder faltar (COPAYNI-131)', () => {
  const schema = `mig_precio_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const migration = new RequireMembershipPrice1765108800000();

  let runner: QueryRunner;
  let dataSource: DataSource;

  /** `QueryRunner.query` devuelve `any`: aquí es donde las filas reciben tipo, una sola vez. */
  const rows = async <T>(sql: string, parameters: unknown[] = []): Promise<T[]> =>
    (await runner.query(sql, parameters)) as T[];

  const PAYOUT = 600_000;
  const TURNS = 6;

  const newUser = async (): Promise<string> => {
    const userId = randomUUID();
    await runner.query(`INSERT INTO users (id, email, status) VALUES ($1, $2, 'active')`, [
      userId,
      `${userId}@test.ayni`,
    ]);
    return userId;
  };

  /** Una junta con un miembro; `price` en nulo representa una membresía anterior a COPAYNI-55. */
  const seedMembership = async (price: string | null): Promise<string> => {
    const circleId = randomUUID();
    await runner.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on)
       VALUES ($1, $2, 'PEN', $3, '2027-01-01')`,
      [circleId, PAYOUT, TURNS],
    );
    await runner.query(
      `INSERT INTO circle_memberships (id, circle_id, user_id, position, idempotency_key, price)
       VALUES ($1, $2, $3, 1, $4, $5)`,
      [randomUUID(), circleId, await newUser(), `k-${circleId}`, price],
    );
    return circleId;
  };

  const nullableOf = async (column: string): Promise<string> => {
    const [found] = await rows<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'circle_memberships' AND column_name = $2`,
      [schema, column],
    );
    return found!.is_nullable;
  };

  beforeAll(async () => {
    const options = dataSourceOptions(validateEnvironment({ ...TEST_ENV }));
    // Pool de una sola conexión: este archivo trabaja entero sobre el runner.
    dataSource = new DataSource({ ...options, extra: { ...options.extra, max: 1 } });
    await dataSource.initialize();
    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.query(`CREATE SCHEMA "${schema}"`);
    await runner.query(`SET search_path TO "${schema}"`);
    for (const Migration of MIGRATIONS) await new Migration().up(runner);
  }, 120_000);

  afterAll(async () => {
    await runner.query('SET search_path TO public');
    await runner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await runner.release();
    await dataSource.destroy();
  });

  /**
   * Cada prueba parte del estado anterior a la migración y de una base sin membresías: las dos
   * que cuentan filas se estorbarían entre sí.
   */
  beforeEach(async () => {
    await migration.down(runner);
    // Borrado dirigido y en orden, no `TRUNCATE ... CASCADE`: el cascade alcanzaría
    // `ledger_transactions`, que es de solo inserción y rechaza el borrado (COPAYNI-58).
    await runner.query('DELETE FROM circle_memberships');
    await runner.query('DELETE FROM circles');
    await runner.query('DELETE FROM users');
  });

  it('deja la columna obligatoria cuando ninguna membresía le falta el precio', async () => {
    await seedMembership(
      await seededPrice(TEST_PRICING, { payout: PAYOUT, turns: TURNS, position: 1 }),
    );
    expect(await nullableOf('price')).toBe('YES');

    await migration.up(runner);

    expect(await nullableOf('price')).toBe('NO');
  });

  it('se niega y cuenta las membresías sin precio en lugar de rellenarlas', async () => {
    await seedMembership(null);
    await seedMembership(null);
    await seedMembership(
      await seededPrice(TEST_PRICING, { payout: PAYOUT, turns: TURNS, position: 1 }),
    );

    await expect(migration.up(runner)).rejects.toThrow(/COPAYNI-131: 2 membresías sin precio/);
    // Y no tocó nada: la columna sigue admitiendo nulo y las dos filas siguen como estaban.
    expect(await nullableOf('price')).toBe('YES');
    const [counted] = await rows<{ pending: number }>(
      'SELECT count(*)::int AS pending FROM circle_memberships WHERE price IS NULL',
    );
    expect(counted?.pending).toBe(2);
  });

  it('el literal JSON null cuenta como falta de precio, antes y después', async () => {
    // El parámetro `'null'` llega a jsonb como el literal JSON null, no como ausencia de valor.
    await seedMembership('null');

    await expect(migration.up(runner)).rejects.toThrow(/COPAYNI-131: 1 membresías sin precio/);

    await runner.query(`UPDATE circle_memberships SET price = $1 WHERE price = 'null'::jsonb`, [
      await seededPrice(TEST_PRICING, { payout: PAYOUT, turns: TURNS, position: 1 }),
    ]);
    await migration.up(runner);

    // Ya migrada, la restricción impide volver a meterlo por la puerta de atrás.
    await expect(
      runner.query(`UPDATE circle_memberships SET price = 'null'::jsonb`),
    ).rejects.toThrow(/ck_circle_memberships_price/);
  });
});
