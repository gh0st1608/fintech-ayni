import { type MigrationInterface, type QueryRunner } from 'typeorm';

import { CIRCLE_VISIBILITIES } from '../../../../modules/circles/domain/value-objects/circle-visibility';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * La visibilidad de la junta: pública o privada (COPAYNI-160).
 *
 * Expansiva y con valor por omisión `public`, que es lo que son **todas** las juntas que ya
 * existen: antes de esta columna no había forma de abrir una que no entrara en el carrusel de
 * recomendadas y en el emparejamiento automático, así que `public` no es una suposición cómoda,
 * es el comportamiento que tenían. `NOT NULL DEFAULT` y no anulable por eso mismo: aquí un
 * `NULL` no diría «no se sabe» —como sí dice en `originated_by`—, diría «no se decidió», y la
 * decisión la toma el esquema una sola vez en vez de dejar que cada consulta la repita con un
 * `COALESCE` que alguien olvidará.
 *
 * El `CHECK` es la otra mitad de la lista blanca del dominio: lo que garantiza que leer un valor
 * desconocido sea un error de esquema y no una junta privada tratada como pública por accidente
 * (`parseCircleVisibility`).
 *
 * **Sin índice**, a diferencia de `originated_by`. No es un olvido: `public` es la práctica
 * totalidad de las filas, así que un índice por visibilidad no descarta nada y PostgreSQL no lo
 * usaría. Las consultas de descubrimiento siguen apoyándose en los índices que ya tenían, y el
 * predicado nuevo solo quita filas del resultado. El día que las privadas sean muchas, el índice
 * que hará falta es uno parcial `WHERE visibility = 'private'` para listarlas, que es otra
 * consulta y otro ticket.
 */
export class AddCircleVisibility1765972800000 implements MigrationInterface {
  name = 'AddCircleVisibility1765972800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE circles
        ADD COLUMN IF NOT EXISTS visibility varchar(16) NOT NULL DEFAULT 'public'
    `);
    await queryRunner.query(`
      ALTER TABLE circles ADD CONSTRAINT ck_circles_visibility
        CHECK (visibility IN (${list(CIRCLE_VISIBILITIES)}))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE circles DROP CONSTRAINT IF EXISTS ck_circles_visibility');
    await queryRunner.query('ALTER TABLE circles DROP COLUMN IF EXISTS visibility');
  }
}
