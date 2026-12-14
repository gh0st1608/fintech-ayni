import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Condonación del cargo por mora (COPAYNI-143): la excepción se **registra**, no se edita el cargo.
 *
 * ## Por qué una tabla y no un asiento del ledger
 *
 * El ticket pedía «un asiento de condonación en el ledger», y el ledger no lo admite: es de doble
 * entrada y sus asientos tienen que sumar cero entre dos cuentas reales (`LedgerTransaction`). La
 * deuda de un expulsado **no está en el ledger**: vive en `circle_expulsions.overdue_amount` y
 * `late_fee_amount`, y solo su cobro genera un movimiento (`debt_recovered`, de `external` al
 * fondo). Condonar un cargo que nunca se asentó no tiene contrapartida que abonar.
 *
 * Meterlo a la fuerza exigiría inventar una cuenta de deuda por cobrar y asentar **todas** las
 * deudas al expulsar, lo que cambia la conciliación del fondo entero. Eso es otra épica, no esta
 * historia.
 *
 * Lo que esta tabla sí da es exactamente lo que el ticket quiere de un asiento: que un revisor vea
 * que la regla se aplicó y que alguien la excepcionó por un motivo. El cargo original queda
 * intacto en `circle_expulsions`; esto se le resta a la vista, como componente propio y visible.
 *
 * ## Idempotencia
 *
 * `approval_id` es único: una aprobación produce una condonación y solo una. Es el mismo recurso
 * que usa el movimiento del fondo (COPAYNI-73), con la clave de la propuesta como ancla, así que
 * dos personas aprobando a la vez no crean dos condonaciones.
 */
export class CreateDelinquencyWaivers1766577600000 implements MigrationInterface {
  name = 'CreateDelinquencyWaivers1766577600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver'))
    `);
    await queryRunner.query(`
      CREATE TABLE delinquency_waivers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        expulsion_id uuid NOT NULL REFERENCES circle_expulsions (id) ON DELETE RESTRICT,
        approval_id uuid NOT NULL REFERENCES staff_approvals (id) ON DELETE RESTRICT,
        amount bigint NOT NULL CHECK (amount > 0),
        currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
        reason_code varchar(32) NOT NULL CHECK (
          reason_code IN ('gateway_failure', 'ayni_error', 'goodwill', 'legal_resolution')
        ),
        note varchar(500),
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_delinquency_waivers_approval UNIQUE (approval_id)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX ix_delinquency_waivers_expulsion ON delinquency_waivers (expulsion_id)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE delinquency_waivers');
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version'))
    `);
  }
}
