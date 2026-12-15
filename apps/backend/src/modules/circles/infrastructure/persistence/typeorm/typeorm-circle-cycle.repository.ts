import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, type Repository } from 'typeorm';

import { LocalDate } from '../../../../../shared/domain/value-objects/local-date';
import { Money } from '../../../../../shared/domain/value-objects/money';
import { Period } from '../../../../../shared/domain/value-objects/period';
import { NotFoundError } from '../../../../../shared/errors/app-error';
import {
  type CircleCycleRepositoryPort,
  type StoredCycle,
} from '../../../application/ports/circle-cycle-repository.port';
import {
  type CircleCycle,
  type CycleState,
  type InstallmentStatus,
} from '../../../domain/entities/circle-cycle';
import { priceOf } from '../../../domain/services/slot-pricing';
import { type StartApproval, type StartDecision } from '../../../domain/services/start-approval';
import { Cadence } from '../../../domain/value-objects/cadence';
import { CircleTerms } from '../../../domain/value-objects/circle-terms';
import { CircleEntity } from './circle.entity';
import { outstandingDebtOf } from './debt-exceptions.sql';
import { fundBalance, insertLedgerTransaction, lockFund } from './ledger.sql';
import { fromStoredPrice, type StoredSlotPrice, toStoredPrice } from './slot-price.mapper';

const toDate = (period: Period): string => `${period.toString()}-01`;

interface CircleRow {
  payout_amount: string;
  currency: string;
  turns: number;
  cadence: string;
  starts_on: string;
  cycle_state: CycleState;
  current_period: string | null;
  current_turn: number | null;
  paused_on: string | null;
  /** Política de mora congelada (COPAYNI-130); los tres van juntos o faltan los tres. */
  delinquency_grace_days: number | null;
  delinquency_late_fee_bps: number | null;
  delinquency_refund_penalty_bps: number | null;
}

interface InstallmentRow {
  id: string;
  user_id: string;
  position: number;
  turn: number | null;
  period: string;
  due_on: string;
  amount: string;
  currency: string;
  status: InstallmentStatus;
}

async function loadApproval(
  manager: EntityManager,
  terms: CircleTerms,
  circleId: string,
): Promise<StartApproval> {
  const [proposal] = await manager.query<
    { payout_amount: string; months: number; respond_by: string }[]
  >(
    `SELECT payout_amount::text AS payout_amount, months,
            to_char(respond_by, 'YYYY-MM-DD') AS respond_by
       FROM circle_start_proposals WHERE circle_id = $1`,
    [circleId],
  );
  const responses = await manager.query<{ user_id: string; decision: StartDecision }[]>(
    'SELECT user_id, decision FROM circle_start_responses WHERE circle_id = $1',
    [circleId],
  );
  return {
    terms: CircleTerms.create({
      payout: Money.of(Number(proposal!.payout_amount), terms.currency),
      turns: proposal!.months,
      // La propuesta cambia cuántos son y el pozo, no cada cuánto pagan.
      cadence: terms.cadence,
      startsOn: terms.startsOn,
    }),
    respondBy: LocalDate.parse(proposal!.respond_by),
    decisions: new Map(responses.map(({ user_id, decision }) => [user_id, decision])),
  };
}

/** La aprobación del inicio (COPAYNI-62): propuesta, salidas y turnos y precios definitivos. */
async function saveStartApproval(manager: EntityManager, cycle: CircleCycle): Promise<void> {
  const { circleId, startProposal } = cycle;
  if (cycle.withdrawnMembers.length > 0) {
    await manager.query(
      'DELETE FROM circle_memberships WHERE circle_id = $1 AND user_id = ANY($2::uuid[])',
      [circleId, cycle.withdrawnMembers],
    );
  }
  if (startProposal) {
    await manager.query('DELETE FROM circle_start_responses WHERE circle_id = $1', [circleId]);
    await manager.query(
      `INSERT INTO circle_start_proposals (circle_id, payout_amount, months, respond_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (circle_id) DO UPDATE SET payout_amount = EXCLUDED.payout_amount,
         months = EXCLUDED.months, respond_by = EXCLUDED.respond_by, created_at = now(),
         round = circle_start_proposals.round + 1`,
      [
        circleId,
        startProposal.terms.payout.amount,
        startProposal.terms.months,
        startProposal.respondBy.toString(),
      ],
    );
  }
  if (cycle.startedReduced) {
    // Primero fuera de rango: el índice único de turnos se valida fila por fila.
    await manager.query(
      'UPDATE circle_memberships SET position = position + 1000 WHERE circle_id = $1',
      [circleId],
    );
    for (const { userId, position, quote } of cycle.members) {
      await manager.query(
        `UPDATE circle_memberships SET position = $3, price = $4
          WHERE circle_id = $1 AND user_id = $2`,
        [circleId, userId, position, JSON.stringify(toStoredPrice(priceOf(quote)))],
      );
    }
  }
}

/**
 * CircleCycleRepositoryPort sobre PostgreSQL. El bloqueo es un advisory lock de transacción por
 * círculo: una segunda ejecución no espera, sigue con otro círculo. Con el círculo bloqueado
 * espera el bloqueo del fondo de garantía (COPAYNI-58), que es uno solo para todos.
 */
@Injectable()
export class TypeOrmCircleCycleRepository implements CircleCycleRepositoryPort {
  constructor(@InjectRepository(CircleEntity) private readonly circles: Repository<CircleEntity>) {}

  async listToAdvance(today: Period): Promise<string[]> {
    const rows = await this.circles.query<{ id: string }[]>(
      `SELECT id FROM circles
        WHERE cycle_state IN ('contributing', 'approving')
              OR (cycle_state = 'collecting' AND starts_on <= $1::date)
        ORDER BY starts_on, id`,
      [toDate(today)],
    );
    return rows.map(({ id }) => id);
  }

  withLock(
    circleId: string,
    work: (stored: StoredCycle) => Promise<CircleCycle>,
    options: { wait?: boolean } = {},
  ): Promise<boolean> {
    return this.circles.manager.transaction(async (manager) => {
      if (options.wait) {
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [circleId]);
      } else {
        const [lock] = await manager.query<{ locked: boolean }[]>(
          'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
          [circleId],
        );
        if (!lock?.locked) return false;
      }
      await lockFund(manager);
      await this.save(manager, await work(await this.load(manager, circleId)));
      return true;
    });
  }

  private async load(manager: EntityManager, circleId: string): Promise<StoredCycle> {
    const [circle] = await manager.query<CircleRow[]>(
      `SELECT payout_amount::text AS payout_amount, currency, turns, cycle_state, cadence,
              current_turn, delinquency_grace_days, delinquency_late_fee_bps,
              delinquency_refund_penalty_bps,
              to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
              to_char(current_period, 'YYYY-MM') AS current_period,
              to_char(paused_on, 'YYYY-MM-DD') AS paused_on
         FROM circles WHERE id = $1`,
      [circleId],
    );
    if (!circle) throw new NotFoundError(`No existe el círculo ${circleId}`, 'CIRCLE_NOT_FOUND');
    const members = await manager.query<
      { user_id: string; position: number; price: StoredSlotPrice | null; deduct: boolean }[]
    >(
      `SELECT m.user_id, m.position, m.price,
              COALESCE(s.deduct_pay_in_from_payout, false) AS deduct
         FROM circle_memberships m
         LEFT JOIN member_payment_settings s ON s.user_id = m.user_id
        WHERE m.circle_id = $1 AND m.expelled_at IS NULL`,
      [circleId],
    );
    const installments = circle.current_period
      ? await manager.query<InstallmentRow[]>(
          // Las del turno en curso. El mes sigue acotando la búsqueda, que es lo que el índice
          // cubre, y el turno la precisa: fuera de la cadencia mensual el mes trae varios turnos.
          // Una fila anterior a la expansión (COPAYNI-107) tiene el turno vacío y entra por su mes.
          `SELECT id, user_id, position, turn, to_char(period, 'YYYY-MM') AS period,
                  to_char(due_on, 'YYYY-MM-DD') AS due_on, amount::text AS amount, currency, status
             FROM circle_installments
            WHERE circle_id = $1 AND period = $2::date
                  AND ($3::smallint IS NULL OR turn IS NULL OR turn = $3)`,
          [circleId, `${circle.current_period}-01`, circle.current_turn],
        )
      : [];

    const pendingRefunds = await manager.query<
      {
        user_id: string;
        paid_amount: string;
        refund_amount: string;
        debt_amount: string;
        currency: string;
      }[]
    >(
      // La deuda viene en la misma fila y neta de condonaciones (COPAYNI-143) y quitas
      // (COPAYNI-144), porque es la que decide si la devolución se congela al cerrar (opción X).
      // Una ya congelada no vuelve: su cierre ya ocurrió, y quien la libera es el cobro de la
      // deuda o finanzas (COPAYNI-145), no otra corrida del ciclo.
      `SELECT user_id, paid_amount::text AS paid_amount, refund_amount::text AS refund_amount,
              currency,
              ${outstandingDebtOf('circle_expulsions')}::text AS debt_amount
         FROM circle_expulsions
        WHERE circle_id = $1 AND refunded_at IS NULL AND refund_frozen_at IS NULL
              AND paid_amount IS NOT NULL AND refund_amount IS NOT NULL`,
      [circleId],
    );

    // Las cuotas que una reversión devolvió a cobrable (COPAYNI-146): el ciclo no vuelve a
    // expulsar por ellas. Se leen por junta y no por cuota porque el motor decide por junta.
    const reinstated = await manager.query<{ installment_id: string }[]>(
      `SELECT r.installment_id
         FROM circle_expulsion_reversals r
         JOIN circle_expulsions e ON e.id = r.expulsion_id
        WHERE e.circle_id = $1`,
      [circleId],
    );

    const terms = CircleTerms.create({
      payout: Money.of(Number(circle.payout_amount), circle.currency),
      turns: circle.turns,
      // La columna la escribe la expansión con `monthly` por defecto (COPAYNI-107), así que un
      // círculo anterior se restaura con la cadencia que siempre tuvo.
      cadence: Cadence.parse(circle.cadence),
      startsOn: LocalDate.parse(circle.starts_on),
    });
    return {
      circleId,
      approval:
        circle.cycle_state === 'approving' ? await loadApproval(manager, terms, circleId) : null,
      fundBalance: await fundBalance(manager, circle.currency),
      pendingRefunds: pendingRefunds.map((row) => ({
        userId: row.user_id,
        paid: Money.of(Number(row.paid_amount), row.currency),
        refund: Money.of(Number(row.refund_amount), row.currency),
        debt: Money.of(Number(row.debt_amount), row.currency),
      })),
      reinstatedInstallments: reinstated.map((row) => row.installment_id),
      terms,
      state: circle.cycle_state,
      // El `CHECK` de la migración garantiza que los tres estén o falten juntos; basta mirar uno.
      delinquency:
        circle.delinquency_grace_days === null
          ? null
          : {
              graceDays: circle.delinquency_grace_days,
              lateFeeBps: circle.delinquency_late_fee_bps!,
              refundPenaltyBps: circle.delinquency_refund_penalty_bps!,
            },
      currentPeriod: circle.current_period ? Period.parse(circle.current_period) : null,
      currentTurn: circle.current_turn,
      pausedOn: circle.paused_on ? LocalDate.parse(circle.paused_on) : null,
      members: members.map(({ user_id, position, price, deduct }) => ({
        userId: user_id,
        position,
        ...(price && { price: fromStoredPrice(price) }),
        deductPayIn: deduct,
      })),
      installments: installments.map((row) => {
        const period = Period.parse(row.period);
        return {
          id: row.id,
          userId: row.user_id,
          position: row.position,
          // Una cuota anterior a la expansión no tiene turno escrito: se deriva del mes contando
          // desde el arranque, igual que el backfill de COPAYNI-107.
          turn: row.turn ?? terms.startsOnPeriod.monthsUntil(period) + 1,
          period,
          dueOn: LocalDate.parse(row.due_on),
          amount: Money.of(Number(row.amount), row.currency),
          status: row.status,
        };
      }),
    };
  }

  private async save(manager: EntityManager, cycle: CircleCycle): Promise<void> {
    await manager.query(
      // `current_period` se conserva para los informes, que hablan en meses; el número de
      // turnos ya no se escribe dos veces (contracción, COPAYNI-109).
      //
      // La política de mora va con `COALESCE` (COPAYNI-130): la fija la primera corrida de una
      // junta que aporta y ninguna posterior la sobreescribe, así que un cambio de configuración
      // no alcanza a una junta ya fijada. Mientras la junta reúne miembros se envían nulos y
      // sigue sin fijar, para que pueda arrancar con la política que esté vigente ese día.
      `UPDATE circles SET cycle_state = $2, current_period = $3, paused_on = $4, starts_on = $5,
              payout_amount = $6, turns = $7, current_turn = $8,
              delinquency_grace_days = COALESCE(delinquency_grace_days, $9),
              delinquency_late_fee_bps = COALESCE(delinquency_late_fee_bps, $10),
              delinquency_refund_penalty_bps = COALESCE(delinquency_refund_penalty_bps, $11)
        WHERE id = $1`,
      [
        cycle.circleId,
        cycle.state,
        cycle.currentPeriod ? toDate(cycle.currentPeriod) : null,
        cycle.pausedOn?.toString() ?? null,
        cycle.terms.startsOn.toString(),
        cycle.terms.payout.amount,
        cycle.terms.turns,
        cycle.currentTurn,
        cycle.hasStartedContributing ? cycle.delinquencyPolicy.graceDays : null,
        cycle.hasStartedContributing ? cycle.delinquencyPolicy.lateFeeBps : null,
        cycle.hasStartedContributing ? cycle.delinquencyPolicy.refundPenaltyBps : null,
      ],
    );
    await saveStartApproval(manager, cycle);
    // Al reanudar en otro mes, las cuotas del turno en curso pasan al mes nuevo (COPAYNI-61). Ya
    // no hace falta moverlas con un UPDATE aparte: desde que el conflicto se resuelve por turno
    // (COPAYNI-109), el upsert de abajo las encuentra por su turno y les corrige el mes.
    for (const event of cycle.adminEvents) {
      await manager.query(
        `INSERT INTO circle_admin_events (circle_id, action, actor_id, reason, before, after)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          cycle.circleId,
          event.action,
          event.actorId,
          event.reason,
          JSON.stringify(event.before),
          JSON.stringify(event.after),
        ],
      );
    }
    for (const installment of cycle.installments) {
      await manager.query(
        // El conflicto se resuelve por turno, que es lo que identifica la cuota: guardar dos
        // veces el mismo turno la actualiza, y una junta con varios turnos en un mes ya puede
        // guardarlos todos (COPAYNI-109).
        `INSERT INTO circle_installments
           (id, circle_id, user_id, position, turn, period, due_on, amount, currency, status,
            paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::varchar,
                 CASE WHEN $10::varchar = 'paid' THEN now() END)
         ON CONFLICT ON CONSTRAINT uq_circle_installments_turn DO UPDATE
           SET status = EXCLUDED.status,
               period = EXCLUDED.period,
               due_on = EXCLUDED.due_on,
               paid_at = COALESCE(circle_installments.paid_at, EXCLUDED.paid_at)`,
        [
          installment.id,
          cycle.circleId,
          installment.userId,
          installment.position,
          installment.turn,
          toDate(installment.period),
          installment.dueOn.toString(),
          installment.amount.amount,
          installment.amount.currency,
          installment.status,
        ],
      );
    }
    for (const payout of cycle.disbursements) {
      await manager.query(
        `INSERT INTO circle_payouts (circle_id, turn, period, user_id, position, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT ON CONSTRAINT uq_circle_payouts_turn DO NOTHING`,
        [
          cycle.circleId,
          payout.turn,
          toDate(payout.period),
          payout.userId,
          payout.position,
          payout.amount.amount,
          payout.amount.currency,
        ],
      );
    }
    for (const expulsion of cycle.expulsions) {
      await manager.query(
        `INSERT INTO circle_expulsions
           (circle_id, user_id, position, period, expelled_on, overdue_amount, late_fee_amount,
            paid_amount, refund_amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT ON CONSTRAINT uq_circle_expulsions_member DO NOTHING`,
        [
          cycle.circleId,
          expulsion.userId,
          expulsion.position,
          toDate(expulsion.period),
          expulsion.expelledOn.toString(),
          expulsion.overdue.amount,
          expulsion.lateFee.amount,
          expulsion.paid?.amount ?? null,
          expulsion.refund?.amount ?? null,
          expulsion.overdue.currency,
        ],
      );
      await manager.query(
        `UPDATE circle_memberships SET expelled_at = now()
          WHERE circle_id = $1 AND user_id = $2 AND expelled_at IS NULL`,
        [cycle.circleId, expulsion.userId],
      );
    }
    for (const transaction of cycle.ledger) {
      await insertLedgerTransaction(manager, transaction);
    }
    if (cycle.isFinished()) {
      // El cierre decidió devolución por devolución (CircleCycle.decideRefunds), así que aquí se
      // marca a quién se le pagó y a quién se le retuvo, por usuario. Marcar el círculo entero
      // daba por pagada también la devolución de quien seguía debiendo (opción X, R20-4).
      const paid = cycle.refunds.map((refund) => refund.userId);
      const frozen = cycle.frozenRefunds.map((refund) => refund.userId);
      if (paid.length > 0) {
        await manager.query(
          `UPDATE circle_expulsions SET refunded_at = now()
            WHERE circle_id = $1 AND user_id = ANY($2::uuid[]) AND refunded_at IS NULL`,
          [cycle.circleId, paid],
        );
      }
      if (frozen.length > 0) {
        await manager.query(
          `UPDATE circle_expulsions SET refund_frozen_at = now()
            WHERE circle_id = $1 AND user_id = ANY($2::uuid[])
              AND refunded_at IS NULL AND refund_frozen_at IS NULL`,
          [cycle.circleId, frozen],
        );
      }
    }
  }
}
