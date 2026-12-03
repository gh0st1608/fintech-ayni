import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El contrato y el pagaré se pueden volver a emitir (COPAYNI-130, decisión del PO del 2026-12-03).
 *
 * Cuando una junta incompleta arranca reducida (COPAYNI-62), cambian **las seis cosas que el
 * documento firmado declara**: el pozo, los turnos, el turno de cada uno, las fechas de
 * vencimiento, la gracia y el cargo por mora. Hasta ahora nada volvía a emitirlo, así que la firma
 * original quedaba describiendo condiciones que nadie iba a aplicar. La decisión del PO —que la
 * junta que todavía no empezó arranque con los parámetros vigentes— lo convierte en deliberado, y
 * entonces hay que re-papelar.
 *
 * Qué cambia aquí:
 *
 * 1. **Estado `superseded`.** El acuerdo anterior no se borra ni se corrige: queda marcado como
 *    sustituido, con su firma y su evidencia intactas. `agreement_signatures` es de solo inserción
 *    y debe seguir siéndolo: registra lo que esa persona firmó ese día, y eso fue cierto.
 * 2. **`supersedes`**, para poder recorrer la cadena desde el vigente hasta el primero.
 * 3. **La unicidad pasa a ser parcial.** `UNIQUE (circle_id, user_id)` impedía la segunda emisión;
 *    ahora solo rige para los que no están sustituidos, de modo que un miembro tiene a la vez un
 *    acuerdo vigente y todos los que lo precedieron.
 *
 * Lo que **no** hace falta tocar, y conviene dejar dicho porque es lo que hace seguro re-emitir
 * sobre una junta que ya arrancó:
 *
 * - `removeMembership` se niega a liberar un turno de una junta que tenga cuotas, así que un
 *   acuerdo re-emitido que venza sin firma **no expulsa a nadie** de la junta en marcha.
 * - `hasUnsigned` entra en la elegibilidad para cobrar el pozo, así que la consecuencia de no
 *   firmar las condiciones nuevas es no cobrar hasta firmarlas. Es la presión en el sitio correcto.
 */
export class ReissueMembershipAgreements1765281600000 implements MigrationInterface {
  name = 'ReissueMembershipAgreements1765281600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE membership_agreements
        DROP CONSTRAINT IF EXISTS membership_agreements_status_check,
        ADD COLUMN supersedes uuid
          REFERENCES membership_agreements (id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE membership_agreements ADD CONSTRAINT ck_membership_agreements_status
        CHECK (status IN ('pending', 'signed', 'expired', 'superseded'))
    `);
    // Un acuerdo sustituido conserva su firma, así que `signed_at` puede seguir puesto: la
    // equivalencia original habría prohibido sustituir uno firmado, que es el caso normal.
    await queryRunner.query(`
      ALTER TABLE membership_agreements
        DROP CONSTRAINT IF EXISTS ck_membership_agreements_signed,
        ADD CONSTRAINT ck_membership_agreements_signed
          CHECK (CASE WHEN status = 'signed' THEN signed_at IS NOT NULL
                      WHEN status = 'superseded' THEN true
                      ELSE signed_at IS NULL END)
    `);
    // La unicidad deja de alcanzar a los sustituidos: es lo que permite la segunda emisión.
    await queryRunner.query(
      'ALTER TABLE membership_agreements DROP CONSTRAINT IF EXISTS uq_membership_agreements_member',
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_membership_agreements_member
        ON membership_agreements (circle_id, user_id) WHERE status <> 'superseded'
    `);
    // Un acuerdo solo sustituye a uno, y nadie se sustituye a sí mismo.
    await queryRunner.query(
      'CREATE UNIQUE INDEX uq_membership_agreements_supersedes ON membership_agreements (supersedes)',
    );
    await queryRunner.query(`
      ALTER TABLE membership_agreements ADD CONSTRAINT ck_membership_agreements_supersedes
        CHECK (supersedes IS NULL OR supersedes <> id)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Vuelve atrás solo si no hay cadenas: con dos emisiones del mismo miembro, la unicidad
    // original no se puede recrear, y es justo lo que esta migración vino a permitir.
    await queryRunner.query(
      'ALTER TABLE membership_agreements DROP CONSTRAINT IF EXISTS ck_membership_agreements_supersedes',
    );
    await queryRunner.query('DROP INDEX IF EXISTS uq_membership_agreements_supersedes');
    await queryRunner.query('DROP INDEX IF EXISTS uq_membership_agreements_member');
    await queryRunner.query('ALTER TABLE membership_agreements DROP COLUMN IF EXISTS supersedes');
    await queryRunner.query(`
      ALTER TABLE membership_agreements
        DROP CONSTRAINT IF EXISTS ck_membership_agreements_signed,
        ADD CONSTRAINT ck_membership_agreements_signed
          CHECK ((status = 'signed') = (signed_at IS NOT NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE membership_agreements
        DROP CONSTRAINT IF EXISTS ck_membership_agreements_status,
        ADD CONSTRAINT membership_agreements_status_check
          CHECK (status IN ('pending', 'signed', 'expired'))
    `);
    await queryRunner.query(`
      ALTER TABLE membership_agreements
        ADD CONSTRAINT uq_membership_agreements_member UNIQUE (circle_id, user_id)
    `);
  }
}
