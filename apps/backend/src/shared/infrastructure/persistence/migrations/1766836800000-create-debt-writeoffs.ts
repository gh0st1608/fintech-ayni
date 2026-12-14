import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Quita de la deuda de un expulsado (COPAYNI-144): cerrar un caso que no se va a cobrar.
 *
 * ## Tabla propia y no una columna más en `delinquency_waivers`
 *
 * Se parecen —las dos son excepciones aprobadas contra una cifra guardada— y no son lo mismo. La
 * condonación de COPAYNI-143 tiene por techo el **cargo por mora** y su catálogo habla de por qué
 * el cargo no debió aplicarse; la quita tiene por techo el **saldo entero** y su catálogo habla de
 * por qué la deuda no se va a cobrar. Compartir tabla obligaría a un `CHECK` condicional por
 * ámbito, que es la forma elegante de no comprobar nada.
 *
 * ## `written_off_at`: la deuda cerrada por quita no es una deuda saldada
 *
 * `settled_at` significa cobrado: lo escribe el pago y alimenta el asiento `debt_recovered`.
 * Reutilizarlo para una quita diría que entró al fondo un dinero que nadie pagó. La columna nueva
 * dice lo otro —cerrada sin cobrar— y es lo que permite que el índice parcial de deudas abiertas
 * siga siendo parcial: `openDebtsOf` está en el camino de unirse a una junta y se consulta en cada
 * intento, así que no puede pasar a unir dos agregados para saber si la deuda sigue viva.
 *
 * La escribe el mismo `INSERT` de la quita cuando el saldo llega a cero, en una sola transacción:
 * una quita registrada con la deuda todavía abierta dejaría a esa persona bloqueada por un saldo
 * de cero.
 *
 * ## Idempotencia
 *
 * `approval_id` único, como en COPAYNI-73 y COPAYNI-143: una aprobación produce una quita y solo
 * una, aunque dos personas la aprueben a la vez.
 */
export class CreateDebtWriteOffs1766836800000 implements MigrationInterface {
  name = 'CreateDebtWriteOffs1766836800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver', 'delinquency.debt_writeoff'))
    `);
    await queryRunner.query(`
      CREATE TABLE debt_writeoffs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        expulsion_id uuid NOT NULL REFERENCES circle_expulsions (id) ON DELETE RESTRICT,
        approval_id uuid NOT NULL REFERENCES staff_approvals (id) ON DELETE RESTRICT,
        amount bigint NOT NULL CHECK (amount > 0),
        currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
        reason_code varchar(32) NOT NULL CHECK (
          reason_code IN ('unlocatable', 'cost_exceeds_debt', 'settlement_agreement',
                          'ayni_error', 'legal_resolution')
        ),
        note varchar(500),
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_debt_writeoffs_approval UNIQUE (approval_id)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX ix_debt_writeoffs_expulsion ON debt_writeoffs (expulsion_id)',
    );
    await queryRunner.query('ALTER TABLE circle_expulsions ADD COLUMN written_off_at timestamptz');
    // El índice de deudas abiertas pasa a excluir las cerradas por quita. Se recrea en vez de
    // añadir otro: son el mismo índice, con una condición más.
    await queryRunner.query('DROP INDEX ix_circle_expulsions_open_debts');
    await queryRunner.query(`
      CREATE INDEX ix_circle_expulsions_open_debts ON circle_expulsions (user_id)
        WHERE settled_at IS NULL AND written_off_at IS NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX ix_circle_expulsions_open_debts');
    await queryRunner.query(
      'CREATE INDEX ix_circle_expulsions_open_debts ON circle_expulsions (user_id)' +
        ' WHERE settled_at IS NULL',
    );
    await queryRunner.query('ALTER TABLE circle_expulsions DROP COLUMN written_off_at');
    await queryRunner.query('DROP TABLE debt_writeoffs');
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver'))
    `);
  }
}
