import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El precio congelado deja de poder faltar (COPAYNI-131).
 *
 * `circle_memberships.price` nació admitiendo nulo (COPAYNI-55) porque las membresías anteriores
 * no lo tenían, y el código las recotizaba con las reglas vigentes. Era inocuo mientras los
 * parámetros solo cambiaran con un despliegue. Deja de serlo con los parámetros versionados
 * (COPAYNI-129): una membresía con `price` en nulo cambiaría de cuota al publicar una versión
 * nueva, sin que nadie lo hubiera decidido, y contra lo que esa persona aceptó.
 *
 * **Esta migración no rellena: se niega a seguir si queda algo por rellenar.** El issue preveía un
 * relleno, y no se hace, por dos razones:
 *
 * 1. Reconstruir un precio exige el reparto de tramos, los bps de fee y descuento, los gastos de
 *    administración y la retención, es decir `SlotPricing` entero. En SQL sería una copia del
 *    dominio que se desincroniza en silencio; importando el dominio, la migración dejaría de ser
 *    replayable, porque una cadena de migraciones sobre una base nueva tiene que dar el mismo
 *    esquema dentro de un año, cuando `SlotPricing` ya haya cambiado.
 * 2. Si los parámetros cambiaron desde que esa persona se unió —y ese es justamente el escenario
 *    que abre la fase 4—, el precio reconstruido **no es el que aceptó**. Congelarlo como si lo
 *    fuera es la recotización silenciosa que este issue viene a cerrar, solo que ya irreversible.
 *
 * Con cuántas filas: 0 de 4 en el dev del 2026-12-02, y producción todavía no tiene la aplicación
 * desplegada. Si algún ambiente tuviera filas, el despliegue se detiene aquí con el número y lo
 * decide una persona, porque reconstruir una cuota es una decisión de negocio y no de una
 * migración.
 *
 * El `jsonb_typeof` no es adorno: `NOT NULL` no impide guardar el literal JSON `null`, que llega a
 * la aplicación como ausencia de precio y reabriría el hueco por la puerta de atrás.
 */
export class RequireMembershipPrice1765108800000 implements MigrationInterface {
  name = 'RequireMembershipPrice1765108800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const [counted] = (await queryRunner.query(
      `SELECT count(*)::int AS pending FROM circle_memberships
        WHERE price IS NULL OR jsonb_typeof(price) <> 'object'`,
    )) as [{ pending: number }];
    if (counted.pending > 0) {
      throw new Error(
        `COPAYNI-131: ${counted.pending} membresías sin precio congelado. No se rellenan aquí: ` +
          'reconstruirlas con los parámetros de hoy les cambiaría la cuota que aceptaron. ' +
          'Hay que decidir una por una antes de aplicar esta migración.',
      );
    }
    await queryRunner.query('ALTER TABLE circle_memberships ALTER COLUMN price SET NOT NULL');
    await queryRunner.query(
      `ALTER TABLE circle_memberships ADD CONSTRAINT ck_circle_memberships_price
        CHECK (jsonb_typeof(price) = 'object')`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE circle_memberships DROP CONSTRAINT IF EXISTS ck_circle_memberships_price',
    );
    await queryRunner.query('ALTER TABLE circle_memberships ALTER COLUMN price DROP NOT NULL');
  }
}
