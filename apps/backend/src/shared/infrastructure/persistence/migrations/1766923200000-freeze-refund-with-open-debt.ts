import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Congelar la devolución mientras la deuda siga viva (opción X, pending-scope §3.1 y R20-4).
 *
 * ## Qué decidió el PO y qué hacía el código
 *
 * El 14/11/2026 el PO decidió que deuda y devolución **no se compensan**: la devolución se
 * congela mientras la deuda esté activa y se libera automáticamente al pagarla. La decisión llegó
 * después de cerrar COPAYNI-57, que es donde habría entrado, así que nunca se implementó: hasta
 * esta migración, al cerrar la junta se pagaba **toda** devolución con `paid` y `refund`, sin
 * mirar si la persona debía algo. COPAYNI-145, que pide liberar una devolución congelada, no
 * tenía sobre qué operar.
 *
 * ## Por qué una columna y no un estado derivado
 *
 * Sin esta columna, `refunded_at IS NULL` significa dos cosas distintas que la vista de mora
 * necesita separar: que la junta todavía no cerró, o que cerró y la devolución quedó retenida.
 * Derivarlo de la deuda tampoco sirve: la congelación se decide **al cerrar la junta** y con el
 * saldo de ese momento, y pagar la deuda después es justo lo que la libera. Si el estado se
 * recalculase, una deuda saldada borraría la prueba de que la devolución llegó a congelarse.
 *
 * El `CHECK` dice lo único que no puede pasar: congelar lo que no existe. Quien ya cobró su pozo
 * no tiene devolución, y por eso la opción X no lo alcanza (pending-scope P6).
 *
 * ## Qué no hace
 *
 * No toca el dinero ya pagado: una devolución con `refunded_at` escrito se quedó como estaba. La
 * congelación solo rige de aquí en adelante, para juntas que todavía no cerraron, porque una
 * devolución que ya salió no se puede retener hacia atrás.
 */
export class FreezeRefundWithOpenDebt1766923200000 implements MigrationInterface {
  name = 'FreezeRefundWithOpenDebt1766923200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE circle_expulsions ADD COLUMN refund_frozen_at timestamptz',
    );
    await queryRunner.query(`
      ALTER TABLE circle_expulsions ADD CONSTRAINT ck_circle_expulsions_frozen_refund
        CHECK (refund_frozen_at IS NULL OR refund_amount IS NOT NULL)
    `);
    // La vista de mora busca las congeladas sin pagar; son pocas y muy consultadas desde la
    // pestaña de devoluciones, así que el índice va parcial sobre justo esas filas.
    await queryRunner.query(`
      CREATE INDEX ix_circle_expulsions_frozen_refunds ON circle_expulsions (circle_id)
        WHERE refund_frozen_at IS NOT NULL AND refunded_at IS NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS ix_circle_expulsions_frozen_refunds');
    await queryRunner.query(
      'ALTER TABLE circle_expulsions DROP CONSTRAINT IF EXISTS ck_circle_expulsions_frozen_refund',
    );
    await queryRunner.query('ALTER TABLE circle_expulsions DROP COLUMN refund_frozen_at');
  }
}
