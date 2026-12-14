import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { Money } from '../../../../../shared/domain/value-objects/money';
import { isUuid } from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type DebtWriteOff,
  type DebtWriteOffsPort,
  type RecordedWriteOff,
} from '../../../application/ports/debt-writeoffs.port';
import { type WriteOffReason } from '../../../domain/services/debt-writeoff';

interface WriteOffRow {
  id: string;
  expulsion_id: string;
  approval_id: string;
  amount: string;
  currency: string;
  reason_code: WriteOffReason;
  note: string | null;
  created_at: Date;
  approved_by: string | null;
  written_off_at: Date | null;
}

const SELECT = `
  SELECT o.id, o.expulsion_id, o.approval_id, o.amount::text AS amount, o.currency,
         o.reason_code, o.note, o.created_at,
         coalesce(a.decided_by_email, a.decided_by) AS approved_by,
         e.written_off_at
    FROM debt_writeoffs o
    JOIN staff_approvals a ON a.id = o.approval_id
    JOIN circle_expulsions e ON e.id = o.expulsion_id`;

/**
 * Lo que queda por cobrar de una deuda, en SQL: lo guardado menos lo condonado (COPAYNI-143) y lo
 * quitado (COPAYNI-144). Las dos sumas van como subconsultas correlacionadas y no como `JOIN`
 * agregado porque aquí se mira **una** fila.
 */
const OUTSTANDING = `
  e.overdue_amount + e.late_fee_amount
    - coalesce((SELECT sum(amount) FROM delinquency_waivers WHERE expulsion_id = e.id), 0)
    - coalesce((SELECT sum(amount) FROM debt_writeoffs WHERE expulsion_id = e.id), 0)`;

const toWriteOff = (row: WriteOffRow): DebtWriteOff => ({
  id: row.id,
  expulsionId: row.expulsion_id,
  approvalId: row.approval_id,
  amount: Money.of(Number(row.amount), row.currency.trim()),
  reasonCode: row.reason_code,
  note: row.note,
  createdAt: new Date(row.created_at),
  approvedBy: row.approved_by,
});

/** Quitas de deuda sobre PostgreSQL (COPAYNI-144). */
@Injectable()
export class SqlDebtWriteOffs implements DebtWriteOffsPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Inserta la quita y cierra la deuda si con ella el saldo llega a cero, **en una transacción**:
   * una quita registrada con la deuda todavía abierta dejaría a esa persona bloqueada para unirse
   * a otra junta por un saldo de cero.
   *
   * La idempotencia es del índice único sobre `approval_id`, no de una lectura previa: entre leer
   * y escribir caben dos aprobaciones simultáneas. Un reintento no inserta nada y el `UPDATE` no
   * encuentra fila que cerrar, así que el estado se lee de la propia expulsión y no de si este
   * intento fue el que la cerró.
   */
  async record(writeOff: {
    expulsionId: string;
    approvalId: string;
    amount: Money;
    reasonCode: WriteOffReason;
    note: string | null;
  }): Promise<RecordedWriteOff> {
    const row = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO debt_writeoffs
           (expulsion_id, approval_id, amount, currency, reason_code, note)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
         ON CONFLICT ON CONSTRAINT uq_debt_writeoffs_approval DO NOTHING`,
        [
          writeOff.expulsionId,
          writeOff.approvalId,
          writeOff.amount.amount,
          writeOff.amount.currency,
          writeOff.reasonCode,
          writeOff.note,
        ],
      );
      await manager.query(
        `UPDATE circle_expulsions e SET written_off_at = now()
          WHERE e.id = $1::uuid AND e.settled_at IS NULL AND e.written_off_at IS NULL
            AND ${OUTSTANDING} <= 0`,
        [writeOff.expulsionId],
      );
      const [found] = await manager.query<WriteOffRow[]>(
        `${SELECT} WHERE o.approval_id = $1::uuid`,
        [writeOff.approvalId],
      );
      return found;
    });
    if (!row) throw new Error('La quita no se pudo registrar');
    return { writeOff: toWriteOff(row), closedDebt: row.written_off_at !== null };
  }

  async writtenOffFor(expulsionId: string): Promise<Money | null> {
    if (!isUuid(expulsionId)) return null;
    const [row] = await this.dataSource.query<{ written_off: string; currency: string }[]>(
      `SELECT sum(amount)::text AS written_off, min(currency) AS currency
         FROM debt_writeoffs WHERE expulsion_id = $1::uuid`,
      [expulsionId],
    );
    // Sin quitas, `sum` es NULL y no hay moneda que devolver: es `null`, no cero, porque quien
    // pregunta ya conoce la moneda de la deuda y no debe inferirla de aquí.
    if (!row?.written_off) return null;
    return Money.of(Number(row.written_off), row.currency.trim());
  }

  async listFor(expulsionId: string): Promise<DebtWriteOff[]> {
    if (!isUuid(expulsionId)) return [];
    const rows = await this.dataSource.query<WriteOffRow[]>(
      `${SELECT} WHERE o.expulsion_id = $1::uuid ORDER BY o.created_at DESC, o.id DESC`,
      [expulsionId],
    );
    return rows.map(toWriteOff);
  }
}
