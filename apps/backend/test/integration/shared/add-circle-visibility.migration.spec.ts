import { randomUUID } from 'node:crypto';

import { DataSource, type QueryRunner } from 'typeorm';

import { validateEnvironment } from '@src/config/env.validation';
import { MIGRATIONS } from '@src/shared/infrastructure/persistence/migrations';
import { AddCircleVisibility1765972800000 } from '@src/shared/infrastructure/persistence/migrations/1765972800000-add-circle-visibility';
import { dataSourceOptions } from '@src/shared/infrastructure/persistence/typeorm-options';
import { TEST_ENV } from '@test/setup-env';

interface VisibilityRow {
  id: string;
  visibility: string;
}

/**
 * La migración de la visibilidad de la junta (COPAYNI-160), contra PostgreSQL real.
 *
 * Lo que hay que demostrar es el primer criterio del ticket: **las juntas que ya existen quedan
 * públicas y su comportamiento no cambia**. Son todas las filas el día del despliegue, y que
 * queden públicas no es una elección cómoda: es lo que eran: antes de esta columna no había forma
 * de abrir una junta que no entrara en el carrusel y en el emparejamiento.
 *
 * El `CHECK` se comprueba aquí y no en una prueba de unidad porque es la otra mitad de la lista
 * blanca: es lo que garantiza que `parseCircleVisibility` solo pueda encontrarse un valor que
 * conoce, y por tanto que su `throw` sea una contradicción de esquema y no un caso corriente.
 *
 * En un esquema propio, como las demás pruebas de migración: añadir y quitar una columna de
 * `circles` toma candados exclusivos que bloquearían a los otros archivos de la suite.
 */
const CHAIN_BEFORE = MIGRATIONS.slice(0, MIGRATIONS.indexOf(AddCircleVisibility1765972800000));

describe('Migración de la visibilidad de la junta (COPAYNI-160)', () => {
  const schema = `mig_visibilidad_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const migration = new AddCircleVisibility1765972800000();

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

  /** Una junta tal como la escribe el código anterior: sin visibilidad, porque no existe. */
  const seedCircle = async (): Promise<string> => {
    const circleId = randomUUID();
    await runner.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state)
       VALUES ($1, 2400000, 'PEN', 12, 'monthly', DATE '2026-11-01', 'collecting')`,
      [circleId],
    );
    return circleId;
  };

  it('las juntas anteriores quedan públicas y se siguen leyendo', async () => {
    const previous = await seedCircle();
    const alsoPrevious = await seedCircle();

    await migration.up(runner);

    const found = await rows<VisibilityRow>(
      'SELECT id, visibility FROM circles WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[previous, alsoPrevious]],
    );
    expect(found).toHaveLength(2);
    for (const row of found) expect(row.visibility).toBe('public');
    // Ninguna fila quedó sin decidir: la columna no admite nulos, así que no hay un tercer estado
    // que cada consulta tenga que resolver con un COALESCE.
    await expect(
      rows<{ count: string }>('SELECT count(*) AS count FROM circles WHERE visibility IS NULL'),
    ).resolves.toEqual([{ count: '0' }]);
  });

  it('una junta nueva puede nacer privada, y sigue siendo pública si no lo dice', async () => {
    const privada = randomUUID();
    await runner.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state,
                            visibility)
       VALUES ($1, 2400000, 'PEN', 12, 'monthly', DATE '2027-03-01', 'collecting', 'private')`,
      [privada],
    );
    const callada = await seedCircle();

    const [vista] = await rows<VisibilityRow>('SELECT id, visibility FROM circles WHERE id = $1', [
      privada,
    ]);
    expect(vista?.visibility).toBe('private');
    const [omitida] = await rows<VisibilityRow>(
      'SELECT id, visibility FROM circles WHERE id = $1',
      [callada],
    );
    expect(omitida?.visibility).toBe('public');
  });

  it('el CHECK rechaza una visibilidad que el dominio no conoce', async () => {
    // Es lo que convierte el `throw` de `parseCircleVisibility` en una contradicción imposible y
    // no en un caso a resolver: sin esto, un valor suelto se leería como lo que no es.
    await expect(
      runner.query(
        `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state,
                              visibility)
         VALUES ($1, 2400000, 'PEN', 12, 'monthly', DATE '2027-03-01', 'collecting', 'unlisted')`,
        [randomUUID()],
      ),
    ).rejects.toThrow(/ck_circles_visibility/);
  });

  it('revertirla deja la tabla como estaba', async () => {
    await migration.down(runner);

    const [column] = await rows<{ count: string }>(
      `SELECT count(*) AS count FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'circles' AND column_name = 'visibility'`,
      [schema],
    );
    expect(column).toEqual({ count: '0' });

    // Y se puede volver a aplicar: el despliegue que falla a medias vuelve a correr la cadena.
    await migration.up(runner);
    const [again] = await rows<{ count: string }>(
      `SELECT count(*) AS count FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'circles' AND column_name = 'visibility'`,
      [schema],
    );
    expect(again).toEqual({ count: '1' });
  });
});
