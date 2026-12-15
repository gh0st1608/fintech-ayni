import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Liberar a mano una devolución retenida (COPAYNI-145), con motivo y doble aprobación.
 *
 * ## Qué resuelve
 *
 * Desde COPAYNI-170 la devolución de un expulsado con deuda viva queda retenida y se libera sola
 * al cobrar la deuda (opción X, pending-scope §3.1). La regla es correcta como norma y deja casos
 * sin salida: una deuda que se cerró por quita y no se va a cobrar nunca, un expulsado por un
 * fallo de la pasarela, o una resolución que obliga a devolver. Para esos casos finanzas libera
 * la devolución **sin** cobrar la deuda, que sigue viva y visible: liberar no es compensar.
 *
 * ## Por qué una tabla y no una columna de motivo
 *
 * `circle_expulsions.refunded_at` dice **cuándo** se pagó, no **por qué** se pagó sin haber
 * cobrado. La mayoría de las devoluciones se pagan sin excepción ninguna —al cerrar sin deuda, o
 * al cobrarla— y una columna de motivo estaría vacía en casi todas las filas. Aquí solo hay una
 * fila cuando alguien tomó la decisión, y es el mismo patrón de excepción registrada de
 * COPAYNI-143 y COPAYNI-144: la regla se sigue viendo y la excepción tiene autor y motivo.
 *
 * ## Idempotencia, que aquí cuesta dinero
 *
 * Esta aprobación desemboca en una transferencia real, así que el doble disparo se corta en
 * cuatro sitios: `approval_id` es único, el `UPDATE` de `refunded_at` exige que siga sin pagarse,
 * el asiento del ledger lleva la clave `refund_paid:<circleId>:<userId>` —la misma que usaría el
 * cierre— y el pago es idempotente por (`circleId`, `userId`). Reintentar la misma aprobación
 * devuelve la liberación que había y no paga otra vez.
 */
export class CreateRefundReleases1767009600000 implements MigrationInterface {
  name = 'CreateRefundReleases1767009600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver', 'delinquency.debt_writeoff',
                          'delinquency.refund_release'))
    `);
    await queryRunner.query(`
      CREATE TABLE refund_releases (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        expulsion_id uuid NOT NULL REFERENCES circle_expulsions (id) ON DELETE RESTRICT,
        approval_id uuid NOT NULL REFERENCES staff_approvals (id) ON DELETE RESTRICT,
        amount bigint NOT NULL CHECK (amount > 0),
        currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
        reason_code varchar(32) NOT NULL CHECK (
          reason_code IN ('debt_written_off', 'gateway_failure', 'legal_resolution',
                          'settlement_agreement', 'ayni_error')),
        note varchar(500),
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_refund_releases_approval UNIQUE (approval_id)
      )
    `);
    // Una devolución se libera a mano una vez: la segunda no tendría nada que soltar. El único
    // sobre la expulsión lo dice en la base, además de comprobarse en el caso de uso.
    await queryRunner.query(
      'CREATE UNIQUE INDEX uq_refund_releases_expulsion ON refund_releases (expulsion_id)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS refund_releases');
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version',
                          'delinquency.late_fee_waiver', 'delinquency.debt_writeoff'))
    `);
  }
}
