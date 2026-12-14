import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { Money } from '../../../../../shared/domain/value-objects/money';
import { isUuid } from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type DelinquencyWaiver,
  type DelinquencyWaiversPort,
} from '../../../application/ports/delinquency-waivers.port';
import { type WaiverReason } from '../../../domain/services/late-fee-waiver';

interface WaiverRow {
  id: string;
  expulsion_id: string;
  approval_id: string;
  amount: string;
  currency: string;
  reason_code: WaiverReason;
  note: string | null;
  created_at: Date;
  approved_by: string | null;
}

const SELECT = `
  SELECT w.id, w.expulsion_id, w.approval_id, w.amount::text AS amount, w.currency,
         w.reason_code, w.note, w.created_at,
         coalesce(a.decided_by_email, a.decided_by) AS approved_by
    FROM delinquency_waivers w
    JOIN staff_approvals a ON a.id = w.approval_id`;

const toWaiver = (row: WaiverRow): DelinquencyWaiver => ({
  id: row.id,
  expulsionId: row.expulsion_id,
  approvalId: row.approval_id,
  amount: Money.of(Number(row.amount), row.currency.trim()),
  reasonCode: row.reason_code,
  note: row.note,
  createdAt: new Date(row.created_at),
  approvedBy: row.approved_by,
});

/** Condonaciones del cargo por mora sobre PostgreSQL (COPAYNI-143). */
@Injectable()
export class SqlDelinquencyWaivers implements DelinquencyWaiversPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * La idempotencia es del índice único sobre `approval_id`, no de una lectura previa: entre leer
   * y escribir caben dos aprobaciones simultáneas. `ON CONFLICT DO NOTHING` más una relectura deja
   * una sola condonación pase lo que pase, y devuelve la que quedó.
   */
  async record(waiver: {
    expulsionId: string;
    approvalId: string;
    amount: Money;
    reasonCode: WaiverReason;
    note: string | null;
  }): Promise<DelinquencyWaiver> {
    await this.dataSource.query(
      `INSERT INTO delinquency_waivers
         (expulsion_id, approval_id, amount, currency, reason_code, note)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
       ON CONFLICT ON CONSTRAINT uq_delinquency_waivers_approval DO NOTHING`,
      [
        waiver.expulsionId,
        waiver.approvalId,
        waiver.amount.amount,
        waiver.amount.currency,
        waiver.reasonCode,
        waiver.note,
      ],
    );
    const [row] = await this.dataSource.query<WaiverRow[]>(
      `${SELECT} WHERE w.approval_id = $1::uuid`,
      [waiver.approvalId],
    );
    if (!row) throw new Error('La condonación no se pudo registrar');
    return toWaiver(row);
  }

  async waivedFor(expulsionId: string): Promise<Money | null> {
    if (!isUuid(expulsionId)) return null;
    const [row] = await this.dataSource.query<{ waived: string; currency: string }[]>(
      `SELECT sum(amount)::text AS waived, min(currency) AS currency
         FROM delinquency_waivers WHERE expulsion_id = $1::uuid`,
      [expulsionId],
    );
    // Sin condonaciones, `sum` es NULL y no hay moneda que devolver: es `null`, no cero, porque
    // quien pregunta ya conoce la moneda de la deuda y no debe inferirla de aquí.
    if (!row?.waived) return null;
    return Money.of(Number(row.waived), row.currency.trim());
  }

  async listFor(expulsionId: string): Promise<DelinquencyWaiver[]> {
    if (!isUuid(expulsionId)) return [];
    const rows = await this.dataSource.query<WaiverRow[]>(
      `${SELECT} WHERE w.expulsion_id = $1::uuid ORDER BY w.created_at DESC, w.id DESC`,
      [expulsionId],
    );
    return rows.map(toWaiver);
  }
}
