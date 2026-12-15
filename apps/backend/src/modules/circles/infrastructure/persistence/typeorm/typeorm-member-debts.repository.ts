import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type Repository } from 'typeorm';

import { Money } from '../../../../../shared/domain/value-objects/money';
import { isUuid } from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type MemberDebt,
  type MemberDebtsPort,
} from '../../../application/ports/member-debts.port';
import { type LedgerTransaction } from '../../../domain/value-objects/ledger-transaction';
import { CircleEntity } from './circle.entity';
import { waivedOf, writtenOffOf } from './debt-exceptions.sql';
import { insertLedgerTransaction } from './ledger.sql';

interface DebtRow {
  id: string;
  circle_id: string;
  overdue_amount: string;
  late_fee_amount: string;
  waived_amount: string;
  written_off_amount: string;
  frozen_refund_amount: string | null;
  currency: string;
}

/**
 * Las columnas que componen una deuda, tal y como las devuelven las dos consultas. Lo condonado
 * (COPAYNI-143) y lo quitado (COPAYNI-144) se leen aquí mismo para que lo que se cobra y las
 * excepciones que lo bajan no salgan de dos lecturas distintas.
 */
const COLUMNS = `id, circle_id, overdue_amount::text AS overdue_amount,
                 late_fee_amount::text AS late_fee_amount,
                 ${waivedOf('circle_expulsions')}::text AS waived_amount,
                 ${writtenOffOf('circle_expulsions')}::text AS written_off_amount,
                 (CASE WHEN refund_frozen_at IS NOT NULL AND refunded_at IS NULL
                       THEN refund_amount END)::text AS frozen_refund_amount, currency`;

/** MemberDebtsPort sobre `circle_expulsions` (COPAYNI-57) y el registro contable (COPAYNI-58). */
@Injectable()
export class TypeOrmMemberDebts implements MemberDebtsPort {
  constructor(@InjectRepository(CircleEntity) private readonly circles: Repository<CircleEntity>) {}

  async openDebtsOf(userId: string): Promise<MemberDebt[]> {
    if (!isUuid(userId)) return [];
    const rows = await this.circles.query<DebtRow[]>(
      // Una deuda cerrada por quita (COPAYNI-144) no es una deuda abierta: deja de bloquear que
      // la persona se una a otra junta, que es para lo que se consulta esto. Una expulsión
      // revertida (COPAYNI-146) tampoco, y por un motivo más fuerte: nunca debió generar deuda.
      // Las tres condiciones son las del índice parcial `ix_circle_expulsions_open_debts`.
      `SELECT ${COLUMNS}
         FROM circle_expulsions
        WHERE user_id = $1 AND settled_at IS NULL AND written_off_at IS NULL
          AND reverted_at IS NULL
        ORDER BY created_at, id`,
      [userId],
    );
    return rows.map((row) => TypeOrmMemberDebts.toDebt(row));
  }

  async settle(
    userId: string,
    circleId: string,
    recovery: (debt: MemberDebt) => LedgerTransaction[],
  ): Promise<MemberDebt | null> {
    if (!isUuid(userId) || !isUuid(circleId)) return null;
    return this.circles.manager.transaction(async (manager) => {
      const [rows] = await manager.query<[DebtRow[], number]>(
        `UPDATE circle_expulsions SET settled_at = now()
          WHERE user_id = $1 AND circle_id = $2 AND settled_at IS NULL
            AND written_off_at IS NULL AND reverted_at IS NULL
          RETURNING ${COLUMNS}`,
        [userId, circleId],
      );
      const [row] = rows;
      if (!row) return null;
      const debt = TypeOrmMemberDebts.toDebt(row);
      // Pagar la deuda libera la devolución congelada (opción X): aquí se da por pagada, y el
      // asiento que la saca de `refunds_payable` lo trae `recovery` en el mismo movimiento. La
      // condición repetida hace la escritura idempotente aunque dos cobros entren a la vez.
      if (debt.frozenRefund) {
        await manager.query(
          `UPDATE circle_expulsions SET refunded_at = now()
            WHERE id = $1 AND refund_frozen_at IS NOT NULL AND refunded_at IS NULL`,
          [row.id],
        );
      }
      for (const transaction of recovery(debt)) {
        await insertLedgerTransaction(manager, transaction);
      }
      return debt;
    });
  }

  private static toDebt(row: DebtRow): MemberDebt {
    return {
      circleId: row.circle_id,
      overdue: Money.of(Number(row.overdue_amount), row.currency),
      lateFee: Money.of(Number(row.late_fee_amount), row.currency),
      waived: Money.of(Number(row.waived_amount), row.currency),
      writtenOff: Money.of(Number(row.written_off_amount), row.currency),
      frozenRefund:
        row.frozen_refund_amount === null
          ? null
          : Money.of(Number(row.frozen_refund_amount), row.currency),
    };
  }
}
