import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { Money } from '../../../../../shared/domain/value-objects/money';
import { isUuid } from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type RecordedRelease,
  type RefundRelease,
  type RefundReleasesPort,
} from '../../../application/ports/refund-releases.port';
import { type ReleaseReason } from '../../../domain/services/refund-release';
import { type LedgerTransaction } from '../../../domain/value-objects/ledger-transaction';
import { insertLedgerTransaction } from './ledger.sql';

interface ReleaseRow {
  id: string;
  expulsion_id: string;
  approval_id: string;
  amount: string;
  currency: string;
  reason_code: ReleaseReason;
  note: string | null;
  created_at: Date;
  approved_by: string | null;
}

const SELECT = `
  SELECT r.id, r.expulsion_id, r.approval_id, r.amount::text AS amount, r.currency,
         r.reason_code, r.note, r.created_at,
         coalesce(a.decided_by_email, a.decided_by) AS approved_by
    FROM refund_releases r
    JOIN staff_approvals a ON a.id = r.approval_id`;

const toRelease = (row: ReleaseRow): RefundRelease => ({
  id: row.id,
  expulsionId: row.expulsion_id,
  approvalId: row.approval_id,
  amount: Money.of(Number(row.amount), row.currency.trim()),
  reasonCode: row.reason_code,
  note: row.note,
  createdAt: new Date(row.created_at),
  approvedBy: row.approved_by,
});

/** Liberaciones de devoluciones retenidas sobre PostgreSQL (COPAYNI-145). */
@Injectable()
export class SqlRefundReleases implements RefundReleasesPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Inserta la liberación, da la devolución por pagada y asienta el movimiento, **en una sola
   * transacción**. Lo que decide si hay que transferir es el `UPDATE`: solo marca la fila que
   * sigue retenida y sin pagar, así que si otra cosa ya la pagó —el cobro de la deuda, u otro
   * intento de esta misma aprobación— no afecta a ninguna fila y no se paga dos veces.
   *
   * La idempotencia es del único sobre `approval_id` y de esa condición en el `UPDATE`, no de una
   * lectura previa: entre leer y escribir caben dos aprobaciones simultáneas. Esta aprobación
   * termina en una transferencia real, así que es la diferencia entre pagar una vez y pagar dos.
   */
  async record(
    release: {
      expulsionId: string;
      approvalId: string;
      amount: Money;
      reasonCode: ReleaseReason;
      note: string | null;
    },
    payment: (amount: Money) => LedgerTransaction | null,
  ): Promise<RecordedRelease> {
    const { row, paid } = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO refund_releases
           (expulsion_id, approval_id, amount, currency, reason_code, note)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
         ON CONFLICT ON CONSTRAINT uq_refund_releases_approval DO NOTHING`,
        [
          release.expulsionId,
          release.approvalId,
          release.amount.amount,
          release.amount.currency,
          release.reasonCode,
          release.note,
        ],
      );
      const [, marked] = await manager.query<[unknown[], number]>(
        `UPDATE circle_expulsions SET refunded_at = now()
          WHERE id = $1::uuid AND refund_frozen_at IS NOT NULL AND refunded_at IS NULL`,
        [release.expulsionId],
      );
      if (marked > 0) {
        const transaction = payment(release.amount);
        if (transaction) await insertLedgerTransaction(manager, transaction);
      }
      const [found] = await manager.query<ReleaseRow[]>(
        `${SELECT} WHERE r.approval_id = $1::uuid`,
        [release.approvalId],
      );
      return { row: found, paid: marked > 0 };
    });
    if (!row) throw new Error('La liberación no se pudo registrar');
    const stored = toRelease(row);
    return { release: stored, toPay: paid ? stored.amount : null };
  }

  async listFor(expulsionId: string): Promise<RefundRelease[]> {
    if (!isUuid(expulsionId)) return [];
    const rows = await this.dataSource.query<ReleaseRow[]>(
      `${SELECT} WHERE r.expulsion_id = $1::uuid ORDER BY r.created_at DESC, r.id DESC`,
      [expulsionId],
    );
    return rows.map(toRelease);
  }
}
