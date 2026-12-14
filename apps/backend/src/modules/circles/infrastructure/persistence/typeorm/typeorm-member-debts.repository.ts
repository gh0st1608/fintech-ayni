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
import { insertLedgerTransaction } from './ledger.sql';

interface DebtRow {
  circle_id: string;
  overdue_amount: string;
  late_fee_amount: string;
  waived_amount: string;
  written_off_amount: string;
  currency: string;
}

/**
 * Lo condonado de esa expulsión (COPAYNI-143). Se lee en la misma consulta que la deuda para que
 * lo que se cobra y lo que se condonó no salgan de dos lecturas distintas.
 */
const WAIVED = `coalesce((SELECT sum(w.amount) FROM delinquency_waivers w
                            WHERE w.expulsion_id = circle_expulsions.id), 0)::text`;

/** Lo quitado de esa deuda (COPAYNI-144), por el mismo motivo que `WAIVED`. */
const WRITTEN_OFF = `coalesce((SELECT sum(o.amount) FROM debt_writeoffs o
                                 WHERE o.expulsion_id = circle_expulsions.id), 0)::text`;

/** Las cuatro columnas que componen una deuda, tal y como las devuelven las dos consultas. */
const COLUMNS = `circle_id, overdue_amount::text AS overdue_amount,
                 late_fee_amount::text AS late_fee_amount, ${WAIVED} AS waived_amount,
                 ${WRITTEN_OFF} AS written_off_amount, currency`;

/** MemberDebtsPort sobre `circle_expulsions` (COPAYNI-57) y el registro contable (COPAYNI-58). */
@Injectable()
export class TypeOrmMemberDebts implements MemberDebtsPort {
  constructor(@InjectRepository(CircleEntity) private readonly circles: Repository<CircleEntity>) {}

  async openDebtsOf(userId: string): Promise<MemberDebt[]> {
    if (!isUuid(userId)) return [];
    const rows = await this.circles.query<DebtRow[]>(
      // Una deuda cerrada por quita (COPAYNI-144) no es una deuda abierta: deja de bloquear que
      // la persona se una a otra junta, que es para lo que se consulta esto.
      `SELECT ${COLUMNS}
         FROM circle_expulsions
        WHERE user_id = $1 AND settled_at IS NULL AND written_off_at IS NULL
        ORDER BY created_at, id`,
      [userId],
    );
    return rows.map((row) => TypeOrmMemberDebts.toDebt(row));
  }

  async settle(
    userId: string,
    circleId: string,
    recovery: (debt: MemberDebt) => LedgerTransaction,
  ): Promise<MemberDebt | null> {
    if (!isUuid(userId) || !isUuid(circleId)) return null;
    return this.circles.manager.transaction(async (manager) => {
      const [rows] = await manager.query<[DebtRow[], number]>(
        `UPDATE circle_expulsions SET settled_at = now()
          WHERE user_id = $1 AND circle_id = $2 AND settled_at IS NULL
            AND written_off_at IS NULL
          RETURNING ${COLUMNS}`,
        [userId, circleId],
      );
      const [row] = rows;
      if (!row) return null;
      const debt = TypeOrmMemberDebts.toDebt(row);
      await insertLedgerTransaction(manager, recovery(debt));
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
    };
  }
}
