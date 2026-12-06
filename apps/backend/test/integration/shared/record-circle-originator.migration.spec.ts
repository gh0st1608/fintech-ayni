import { randomUUID } from 'node:crypto';

import { DataSource, type QueryRunner } from 'typeorm';

import { validateEnvironment } from '@src/config/env.validation';
import { MIGRATIONS } from '@src/shared/infrastructure/persistence/migrations';
import { RecordCircleOriginator1765540800000 } from '@src/shared/infrastructure/persistence/migrations/1765540800000-record-circle-originator';
import { dataSourceOptions } from '@src/shared/infrastructure/persistence/typeorm-options';
import { TEST_ENV } from '@test/setup-env';

interface OriginatorRow {
  id: string;
  originated_by: string | null;
}

/**
 * La migración que registra quién originó cada junta (COPAYNI-152), contra PostgreSQL real.
 *
 * Lo que hay que demostrar no es que la columna aparezca: es que **las juntas que ya existen
 * sobreviven**. Son el caso mayoritario el día del despliegue, y el criterio del ticket dice que
 * su originador queda nulo y nada falla al leerlas.
 *
 * En un esquema propio y no en el `public` que comparte la suite: añadir y quitar una columna de
 * `circles` toma candados exclusivos, y hacerlo en el esquema compartido bloquearía a los demás
 * archivos, que corren en paralelo.
 */
const CHAIN_BEFORE = MIGRATIONS.slice(0, MIGRATIONS.indexOf(RecordCircleOriginator1765540800000));

describe('Migración del originador de la junta (COPAYNI-152)', () => {
  const schema = `mig_originador_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const migration = new RecordCircleOriginator1765540800000();

  let runner: QueryRunner;
  let dataSource: DataSource;

  const rows = async <T>(sql: string, parameters: unknown[] = []): Promise<T[]> =>
    (await runner.query(sql, parameters)) as T[];

  beforeAll(async () => {
    const options = dataSourceOptions(validateEnvironment({ ...TEST_ENV }));
    dataSource = new DataSource({ ...options, extra: { ...options.extra, max: 1 } });
    await dataSource.initialize();
    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.query(`CREATE SCHEMA "${schema}"`);
    await runner.query(`SET search_path TO "${schema}"`);
    // La cadena **sin** esta migración: es el esquema sobre el que se aplica de verdad.
    for (const Migration of CHAIN_BEFORE) await new Migration().up(runner);
  }, 120_000);

  afterAll(async () => {
    await runner.query('SET search_path TO public');
    await runner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await runner.release();
    await dataSource.destroy();
  });

  /** Una junta tal como la escribe el código anterior: sin originador, porque no existe. */
  const seedCircle = async (): Promise<string> => {
    const circleId = randomUUID();
    await runner.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state)
       VALUES ($1, 2400000, 'PEN', 12, 'monthly', DATE '2026-11-01', 'collecting')`,
      [circleId],
    );
    return circleId;
  };

  it('una junta anterior queda con originador nulo y se sigue leyendo', async () => {
    const previous = await seedCircle();

    await migration.up(runner);

    const [row] = await rows<OriginatorRow>('SELECT id, originated_by FROM circles WHERE id = $1', [
      previous,
    ]);
    expect(row).toMatchObject({ id: previous, originated_by: null });
  });

  it('una junta nueva guarda a quien la originó', async () => {
    const originator = randomUUID();
    await runner.query(`INSERT INTO users (id, email, status) VALUES ($1, $2, 'active')`, [
      originator,
      `${originator}@test.ayni`,
    ]);
    const circleId = randomUUID();

    await runner.query(
      `INSERT INTO circles
         (id, payout_amount, currency, turns, cadence, starts_on, cycle_state, originated_by)
       VALUES ($1, 2400000, 'PEN', 12, 'monthly', DATE '2026-12-01', 'collecting', $2)`,
      [circleId, originator],
    );

    const [row] = await rows<OriginatorRow>('SELECT id, originated_by FROM circles WHERE id = $1', [
      circleId,
    ]);
    expect(row?.originated_by).toBe(originator);
  });

  it('volver atrás no pierde ninguna junta', async () => {
    const before = await rows<{ total: string }>('SELECT count(*) AS total FROM circles');

    await migration.down(runner);

    const after = await rows<{ total: string }>('SELECT count(*) AS total FROM circles');
    expect(after[0]?.total).toBe(before[0]?.total);
    // Y la columna ya no está, así que volver a aplicarla es seguro.
    await expect(rows('SELECT originated_by FROM circles LIMIT 1')).rejects.toThrow(
      /originated_by/,
    );
    await migration.up(runner);
  });
});
