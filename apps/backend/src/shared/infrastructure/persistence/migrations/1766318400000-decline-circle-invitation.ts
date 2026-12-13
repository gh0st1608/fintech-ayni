import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Rechazar una invitación a una junta privada (COPAYNI-162).
 *
 * **Solo la fecha, sin quién.** Un criterio de la historia es que rechazar no deje nada
 * registrado contra quien rechaza, y una columna con su identificador sería exactamente eso: una
 * fila consultable para siempre que dice «esta persona dijo no». Quien invitó no la necesita —ya
 * sabe a quién mandó cada enlace, por el nombre que él mismo escribió— y con la fecha su pantalla
 * puede decir «el hermano lo rechazó el martes», que es todo lo que el criterio le promete.
 *
 * El desenlace pasa de dos salidas a tres y sigue siendo excluyente: o se anuló, o alguien entró
 * con ella, o se rechazó. La restricción se rehace en lugar de añadir otra porque la de antes
 * —«no las dos a la vez»— no dice nada de la tercera, y dos restricciones parciales dejarían
 * pasar la fila anulada y rechazada a la vez, que no significa nada.
 */
export class DeclineCircleInvitation1766318400000 implements MigrationInterface {
  name = 'DeclineCircleInvitation1766318400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE circle_invitations ADD COLUMN declined_at timestamptz');
    await queryRunner.query(
      'ALTER TABLE circle_invitations DROP CONSTRAINT ck_circle_invitations_outcome',
    );
    await queryRunner.query(`
      ALTER TABLE circle_invitations
        ADD CONSTRAINT ck_circle_invitations_outcome
        CHECK (
          (revoked_at IS NOT NULL)::int
          + (accepted_at IS NOT NULL)::int
          + (declined_at IS NOT NULL)::int <= 1
        )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    /*
     * Primero las filas rechazadas y después la columna: al volver atrás, una invitación
     * rechazada no es ni anulada ni aceptada, y dejarla como pendiente la devolvería al estado en
     * que servía. Anularla es lo más cerca que el esquema anterior tiene de «ya no sirve», y es
     * además lo que quien invitó ya veía en su pantalla.
     */
    await queryRunner.query(
      'UPDATE circle_invitations SET revoked_at = declined_at WHERE declined_at IS NOT NULL',
    );
    await queryRunner.query(
      'ALTER TABLE circle_invitations DROP CONSTRAINT ck_circle_invitations_outcome',
    );
    await queryRunner.query('ALTER TABLE circle_invitations DROP COLUMN declined_at');
    await queryRunner.query(`
      ALTER TABLE circle_invitations
        ADD CONSTRAINT ck_circle_invitations_outcome
        CHECK (revoked_at IS NULL OR accepted_at IS NULL)
    `);
  }
}
