import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Las invitaciones a una junta privada (COPAYNI-161): **una por persona y de un solo uso**.
 *
 * Esa forma la exige la historia, no la comodidad. Un único enlace para toda la junta no se
 * podría anular para una sola persona ni diría quién aceptó y quién falta —dos de sus criterios—
 * y, reenviado, daría entrada a un desconocido a la junta entera, que es la fuga que COPAYNI-164
 * cerró. Con una fila por persona, lo peor que hace un reenvío es gastar un turno.
 *
 * El nombre (`label`) es el que escribe quien invita y **solo él lo ve**. No sale de ningún dato
 * del invitado, porque todavía no hay invitado: es lo que permite decir «Mamá aceptó, el hermano
 * no» sin pedir un teléfono o un correo antes de tiempo, y por eso no es un dato de contacto ni
 * se trata como tal.
 *
 * **La caducidad no se guarda.** Una invitación vence cuando empieza su junta (D17, decisión 6),
 * y esa fecha ya está en `circles`; copiarla aquí abriría la posibilidad de que las dos
 * discreparan si la junta mueve su arranque. El desenlace sí se guarda, y es excluyente: o se
 * anuló (`revoked_at`) o alguien entró con ella (`accepted_by` con `accepted_at`).
 *
 * Los dos índices únicos son la barrera ante aceptaciones simultáneas:
 *
 * 1. El código es único en toda la tabla. Es lo único que impide que dos invitaciones distintas
 *    lleven a la misma persona a la junta equivocada, y es también lo que hace que el generador
 *    pueda ser optimista: emite, y si choca, reintenta.
 * 2. Una persona entra **una vez** en una junta por invitación. Parcial, solo sobre las
 *    aceptadas, porque la misma persona puede recibir varias invitaciones a la misma junta —le
 *    reenviaron una, le mandaron otra— y eso no es un error mientras solo consuma una.
 */
export class CreateCircleInvitations1766232000000 implements MigrationInterface {
  name = 'CreateCircleInvitations1766232000000';

  private static readonly PARAMETER_KEY = 'CIRCLE_INVITE_LINK_BASE_URL';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE circle_invitations (
        id uuid PRIMARY KEY,
        circle_id uuid NOT NULL REFERENCES circles (id) ON DELETE CASCADE,
        /* Ocho caracteres del alfabeto sin ambigüedades: se dicta por teléfono. */
        code varchar(8) NOT NULL,
        /* El nombre que puso quien invita, para reconocer a quién mandó cada enlace. */
        label varchar(60) NOT NULL CHECK (btrim(label) <> ''),
        invited_by uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        /* Desenlace, excluyente: o se anuló… */
        revoked_at timestamptz,
        /* …o alguien entró con ella (COPAYNI-162). */
        accepted_by uuid REFERENCES users (id) ON DELETE RESTRICT,
        accepted_at timestamptz,
        CONSTRAINT ck_circle_invitations_accepted
          CHECK ((accepted_by IS NULL) = (accepted_at IS NULL)),
        CONSTRAINT ck_circle_invitations_outcome
          CHECK (revoked_at IS NULL OR accepted_at IS NULL)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_circle_invitations_code ON circle_invitations (code)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_circle_invitations_accepted_user
        ON circle_invitations (circle_id, accepted_by)
        WHERE accepted_by IS NOT NULL
    `);
    // «Las invitaciones de esta junta, de la más reciente a la más antigua» es la única lista.
    await queryRunner.query(`
      CREATE INDEX ix_circle_invitations_circle
        ON circle_invitations (circle_id, created_at DESC)
    `);

    /*
     * La base del enlace, en el catálogo (COPAYNI-133). Va en esta migración porque es lo que
     * hace compartible lo que esta tabla guarda, y separarlas dejaría la invitación sin enlace.
     * Solo el metadato: sin versión publicada el puerto resuelve al entorno.
     */
    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'string', NULL, true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        CreateCircleInvitations1766232000000.PARAMETER_KEY,
        'Base del enlace de invitación a una junta privada (COPAYNI-161); pasará a una URL https ' +
          'cuando existan los enlaces universales',
      ],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS circle_invitations');
    await queryRunner.query(
      `DELETE FROM business_parameters p
        WHERE p.key = $1
          AND NOT EXISTS (
            SELECT 1 FROM business_parameter_versions v WHERE v.parameter_key = p.key
          )`,
      [CreateCircleInvitations1766232000000.PARAMETER_KEY],
    );
  }
}
