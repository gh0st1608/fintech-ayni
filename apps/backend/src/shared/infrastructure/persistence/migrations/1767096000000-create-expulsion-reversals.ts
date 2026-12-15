import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Revertir una expulsión causada por un fallo de cobro ajeno al miembro (COPAYNI-146), con motivo
 * y doble aprobación.
 *
 * ## Qué resuelve
 *
 * Se expulsa por **una sola** cuota con un intento de cobro fallido, y la gracia son 3 días
 * corridos (R20). Con una pasarela que puede caerse por su cuenta y un vencimiento que cae en
 * feriado, eso expulsa a alguien que no hizo nada mal: pierde el turno, se le genera deuda, deja
 * de poder unirse a otra junta y su devolución queda retenida (pending-scope P12, abierto). Hasta
 * ahora no había forma de deshacerlo.
 *
 * ## Por qué una tabla, y qué guarda que no esté en otro sitio
 *
 * La expulsión **no se borra**: queda en el historial marcada con `reverted_at`, porque pasó y
 * tuvo efectos. La fila de aquí es la excepción con autor y motivo, igual que COPAYNI-143, 144 y
 * 145, y guarda dos cosas que no se pueden recalcular después:
 *
 * - `installment_id`: la cuota que causó la expulsión. Revertir la devuelve a cobrable, y el ciclo
 *   **no vuelve a expulsar por esa cuota**: su gracia ya venció y sin esto la expulsaría otra vez
 *   a la mañana siguiente, en bucle. La inmunidad es de esa cuota y no del miembro: si falla otra
 *   más adelante, se expulsa con normalidad.
 * - `retention_returned`: a quien ya había cobrado su pozo, la expulsión le aplicó la retención y
 *   la movió al fondo (COPAYNI-60). Revertir la devuelve con el asiento `retention_returned`, para
 *   que el fondo no se quede con un dinero que dejó de tocarle. Es `NULL` para quien no cobró.
 *
 * ## Qué garantiza la base y qué el caso de uso
 *
 * **El turno lo garantiza la base.** Reponer al miembro es `expelled_at = NULL`, y
 * `uq_circle_memberships_position` es único por (`circle_id`, `position`) donde `expelled_at IS
 * NULL`: si otro ya tomó el turno (COPAYNI-59), el `UPDATE` revienta. El caso de uso lo comprueba
 * antes para poder decir qué pasó, pero entre leer y escribir cabe que alguien lo tome, y es el
 * único lo que impide dos miembros en el mismo turno.
 *
 * La reversión es atómica sobre cuatro efectos —membresía, deuda, cuota y devolución— y por eso
 * todo va en una transacción. `approval_id` único y un único por expulsión cortan el reintento.
 */
export class CreateExpulsionReversals1767096000000 implements MigrationInterface {
  name = 'CreateExpulsionReversals1767096000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver', 'delinquency.debt_writeoff',
                          'delinquency.refund_release', 'delinquency.expulsion_reversal'))
    `);
    // Devolver la retención al miembro es un movimiento nuevo, no el inverso de uno existente: el
    // ledger no se edita, se le añade el asiento que deshace el efecto.
    await queryRunner.query(
      'ALTER TABLE ledger_transactions DROP CONSTRAINT IF EXISTS ledger_transactions_kind_check',
    );
    await queryRunner.query(`
      ALTER TABLE ledger_transactions ADD CONSTRAINT ledger_transactions_kind_check
        CHECK (kind IN ('collection', 'coverage', 'payout', 'operator_residual',
                        'fund_contribution', 'pot_returned', 'fund_debt_to_member', 'refund_due',
                        'penalty', 'refund_paid', 'debt_recovered', 'seed_capital', 'adjustment',
                        'retention_held', 'retention_applied', 'retention_to_fund',
                        'retention_returned', 'payin_deducted', 'referral_discount'))
    `);
    await queryRunner.query('ALTER TABLE circle_expulsions ADD COLUMN reverted_at timestamptz');
    // Una expulsión revertida deja de ser deuda: el índice de deudas abiertas está en el camino de
    // unirse a una junta, así que la condición va en el índice y no en cada consulta.
    await queryRunner.query('DROP INDEX IF EXISTS ix_circle_expulsions_open_debts');
    await queryRunner.query(`
      CREATE INDEX ix_circle_expulsions_open_debts ON circle_expulsions (user_id)
        WHERE settled_at IS NULL AND written_off_at IS NULL AND reverted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE TABLE circle_expulsion_reversals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        expulsion_id uuid NOT NULL REFERENCES circle_expulsions (id) ON DELETE RESTRICT,
        approval_id uuid NOT NULL REFERENCES staff_approvals (id) ON DELETE RESTRICT,
        installment_id uuid NOT NULL REFERENCES circle_installments (id) ON DELETE RESTRICT,
        reason_code varchar(32) NOT NULL CHECK (
          reason_code IN ('gateway_outage', 'payment_in_transit', 'grace_on_holiday',
                          'ayni_error', 'legal_resolution')),
        note varchar(500),
        retention_returned bigint CHECK (retention_returned > 0),
        currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_circle_expulsion_reversals_approval UNIQUE (approval_id)
      )
    `);
    // Una expulsión se revierte una sola vez: la segunda no tendría nada que deshacer.
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_circle_expulsion_reversals_expulsion
        ON circle_expulsion_reversals (expulsion_id)
    `);
    // Las cuotas inmunizadas se leen al reconstruir el ciclo de una junta, no por cuota suelta.
    await queryRunner.query(`
      CREATE INDEX ix_circle_expulsion_reversals_installment
        ON circle_expulsion_reversals (installment_id)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS circle_expulsion_reversals');
    await queryRunner.query('DROP INDEX IF EXISTS ix_circle_expulsions_open_debts');
    await queryRunner.query(`
      CREATE INDEX ix_circle_expulsions_open_debts ON circle_expulsions (user_id)
        WHERE settled_at IS NULL AND written_off_at IS NULL
    `);
    await queryRunner.query('ALTER TABLE circle_expulsions DROP COLUMN IF EXISTS reverted_at');
    await queryRunner.query(
      'ALTER TABLE ledger_transactions DROP CONSTRAINT IF EXISTS ledger_transactions_kind_check',
    );
    await queryRunner.query(`
      ALTER TABLE ledger_transactions ADD CONSTRAINT ledger_transactions_kind_check
        CHECK (kind IN ('collection', 'coverage', 'payout', 'operator_residual',
                        'fund_contribution', 'pot_returned', 'fund_debt_to_member', 'refund_due',
                        'penalty', 'refund_paid', 'debt_recovered', 'seed_capital', 'adjustment',
                        'retention_held', 'retention_applied', 'retention_to_fund',
                        'payin_deducted', 'referral_discount'))
    `);
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver', 'delinquency.debt_writeoff',
                          'delinquency.refund_release'))
    `);
  }
}
