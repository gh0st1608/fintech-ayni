import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { Money } from '../../../../../shared/domain/value-objects/money';
import {
  isUuid,
  PG_UNIQUE_VIOLATION,
  violatedConstraint,
} from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  TurnAlreadyTakenError,
  type ExpulsionReversal,
  type ExpulsionReversalsPort,
  type RecordedReversal,
} from '../../../application/ports/expulsion-reversals.port';
import { type ReversalReason } from '../../../domain/services/expulsion-reversal';
import { type LedgerTransaction } from '../../../domain/value-objects/ledger-transaction';
import { insertLedgerTransaction } from './ledger.sql';

interface ReversalRow {
  id: string;
  expulsion_id: string;
  approval_id: string;
  installment_id: string;
  reason_code: ReversalReason;
  note: string | null;
  retention_returned: string | null;
  currency: string;
  created_at: Date;
  approved_by: string | null;
}

const SELECT = `
  SELECT r.id, r.expulsion_id, r.approval_id, r.installment_id, r.reason_code, r.note,
         r.retention_returned::text AS retention_returned, r.currency, r.created_at,
         coalesce(a.decided_by_email, a.decided_by) AS approved_by
    FROM circle_expulsion_reversals r
    JOIN staff_approvals a ON a.id = r.approval_id`;

const toReversal = (row: ReversalRow): ExpulsionReversal => ({
  id: row.id,
  expulsionId: row.expulsion_id,
  approvalId: row.approval_id,
  installmentId: row.installment_id,
  reasonCode: row.reason_code,
  note: row.note,
  retentionReturned:
    row.retention_returned === null
      ? null
      : Money.of(Number(row.retention_returned), row.currency.trim()),
  createdAt: new Date(row.created_at),
  approvedBy: row.approved_by,
});

/** Reversiones de expulsiones sobre PostgreSQL (COPAYNI-146). */
@Injectable()
export class SqlExpulsionReversals implements ExpulsionReversalsPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Los cuatro efectos y el registro, en una sola transacción.
   *
   * **El turno lo decide la base.** Reponer la membresía es `expelled_at = NULL`, y el único
   * parcial `uq_circle_memberships_position` cubre (`circle_id`, `position`) donde `expelled_at IS
   * NULL`: si otro miembro ya tomó ese turno (COPAYNI-59), el `UPDATE` revienta y se traduce a
   * `TurnAlreadyTakenError`. Comprobarlo antes en el caso de uso sirve para dar el mensaje, pero
   * entre leer y escribir cabe que alguien lo tome; esto es lo que impide dos en el mismo turno.
   *
   * La idempotencia es del único sobre `approval_id`: si esa aprobación ya tenía reversión, se
   * devuelve la que había con `applied: false` y **no se vuelve a tocar nada**. Repetir aquí
   * devolvería la retención dos veces, que es dinero que sale del fondo.
   */
  async record(
    reversal: {
      expulsionId: string;
      approvalId: string;
      installmentId: string;
      reasonCode: ReversalReason;
      note: string | null;
    },
    retention: LedgerTransaction | null,
  ): Promise<RecordedReversal> {
    const { row, applied } = await this.dataSource.transaction(async (manager) => {
      const [expulsion] = await manager.query<
        { circle_id: string; user_id: string; position: number; currency: string }[]
      >(
        `SELECT circle_id, user_id, position, currency FROM circle_expulsions
          WHERE id = $1::uuid FOR UPDATE`,
        [reversal.expulsionId],
      );
      if (!expulsion) throw new Error('La expulsión no existe');
      const inserted = await manager.query<{ id: string }[]>(
        `INSERT INTO circle_expulsion_reversals
           (expulsion_id, approval_id, installment_id, reason_code, note, retention_returned,
            currency)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7)
         ON CONFLICT ON CONSTRAINT uq_circle_expulsion_reversals_approval DO NOTHING
         RETURNING id`,
        [
          reversal.expulsionId,
          reversal.approvalId,
          reversal.installmentId,
          reversal.reasonCode,
          reversal.note,
          retention?.netFor('retention_held').amount ?? null,
          expulsion.currency.trim(),
        ],
      );
      if (inserted.length > 0) {
        await manager.query(
          `UPDATE circle_expulsions SET reverted_at = now()
            WHERE id = $1::uuid AND reverted_at IS NULL`,
          [reversal.expulsionId],
        );
        await this.reinstate(manager, expulsion);
        // La cuota vuelve a cobrable, sin el cargo: el cargo vivía en la expulsión, que ya no
        // cuenta. El ciclo no la vuelve a expulsar por ella porque la reversión la inmuniza.
        await manager.query(
          `UPDATE circle_installments SET status = 'overdue'
            WHERE id = $1::uuid AND status = 'defaulted'`,
          [reversal.installmentId],
        );
        if (retention) await insertLedgerTransaction(manager, retention);
      }
      const [found] = await manager.query<ReversalRow[]>(
        `${SELECT} WHERE r.approval_id = $1::uuid`,
        [reversal.approvalId],
      );
      return { row: found, applied: inserted.length > 0 };
    });
    if (!row) throw new Error('La reversión no se pudo registrar');
    return { reversal: toReversal(row), applied };
  }

  private async reinstate(
    manager: { query: DataSource['query'] },
    expulsion: { circle_id: string; user_id: string; position: number },
  ): Promise<void> {
    try {
      await manager.query(
        `UPDATE circle_memberships SET expelled_at = NULL
          WHERE circle_id = $1::uuid AND user_id = $2::uuid AND expelled_at IS NOT NULL`,
        [expulsion.circle_id, expulsion.user_id],
      );
    } catch (error) {
      if (violatedConstraint(error, PG_UNIQUE_VIOLATION) === 'uq_circle_memberships_position') {
        throw new TurnAlreadyTakenError(expulsion.position);
      }
      throw error;
    }
  }

  async listFor(expulsionId: string): Promise<ExpulsionReversal[]> {
    if (!isUuid(expulsionId)) return [];
    const rows = await this.dataSource.query<ReversalRow[]>(
      `${SELECT} WHERE r.expulsion_id = $1::uuid ORDER BY r.created_at DESC, r.id DESC`,
      [expulsionId],
    );
    return rows.map(toReversal);
  }
}
