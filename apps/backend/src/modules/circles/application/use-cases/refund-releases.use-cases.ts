import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  STAFF_APPROVAL_SETTINGS_RESOLVER,
  type StaffApprovalSettingsResolverPort,
} from '../../../parameters/application/approval-settings-resolvers';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { Money } from '../../../../shared/domain/value-objects/money';
import { ConflictError, NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import { refundPaidTransaction } from '../../domain/services/period-settlement';
import { isReleaseReason } from '../../domain/services/refund-release';
import {
  ApprovalNotPendingError,
  effectiveStatus,
  isRefundRelease,
  sameStaff,
  SelfApprovalError,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../domain/staff-approval';
import { DISBURSEMENTS, type DisbursementsPort } from '../ports/cycle-payments.port';
import { REFUND_RELEASES, type RefundReleasesPort } from '../ports/refund-releases.port';
import { STAFF_APPROVALS, type StaffApprovalsPort } from '../ports/staff-approvals.port';
import {
  DELINQUENCY_QUERY,
  type DelinquencyQueryPort,
  type StoredDebt,
} from './admin-delinquency.use-cases';

const ACTION = 'delinquency.refund_release' as const;
const HOUR_MS = 3_600_000;
/** Cuántas pendientes se revisan al buscar un choque: la bandeja nunca tiene tantas. */
const PENDING_SCAN = 100;

const notFound = (): NotFoundError =>
  new NotFoundError('No existe esa propuesta', 'APPROVAL_NOT_FOUND');

/**
 * La junta todavía no ha cerrado, así que no hay devolución que liberar.
 *
 * No es un tecnicismo: la devolución **se calcula al cerrar** el círculo, no al expulsar, para que
 * el dinero siga sirviendo al pozo mientras tanto (decisión del PO, pending-scope §3.1). Antes de
 * eso no existe la cifra, y por tanto tampoco puede estar retenida.
 */
export class CircleNotFinishedError extends ConflictError {
  constructor(expulsionId: string, state: string) {
    super(
      'CIRCLE_NOT_FINISHED',
      'La junta todavía no ha cerrado: la devolución se calcula al cerrarla, ' +
        'así que no hay nada que liberar',
      { expulsionId, cycleState: state },
    );
  }
}

/** Esa expulsión no tiene devolución: la persona ya había cobrado su pozo. */
export class NoRefundToReleaseError extends ConflictError {
  constructor(expulsionId: string) {
    super(
      'NO_REFUND_TO_RELEASE',
      'Esa persona ya había cobrado su pozo, así que no tiene devolución',
      { expulsionId },
    );
  }
}

/** La devolución ya se pagó: al cerrar sin deuda, al cobrarla, o por una liberación anterior. */
export class RefundAlreadyPaidError extends ConflictError {
  constructor(expulsionId: string) {
    super('REFUND_ALREADY_PAID', 'Esa devolución ya está pagada', { expulsionId });
  }
}

/**
 * La devolución no está retenida, aunque la junta haya cerrado y la persona tenga devolución.
 *
 * Pasa cuando al cerrar no había deuda: entonces se pagó sin más y no hay excepción que hacer.
 */
export class RefundNotFrozenError extends ConflictError {
  constructor(expulsionId: string) {
    super('REFUND_NOT_FROZEN', 'Esa devolución no está retenida por deuda', { expulsionId });
  }
}

/** Esa devolución ya tiene una liberación esperando decisión. */
export class ReleaseAlreadyPendingError extends ConflictError {
  constructor(expulsionId: string) {
    super('RELEASE_PROPOSAL_PENDING', 'Esa devolución ya tiene una liberación pendiente', {
      expulsionId,
    });
  }
}

export interface ProposeRefundReleaseCommand {
  expulsionId: string;
  reasonCode: string;
  note?: string;
  staff: StaffActor;
}

/**
 * `POST /admin/v1/delinquency/debts/:expulsionId/refund-release` (COPAYNI-145): propone liberar la
 * devolución retenida. **No paga nada**: queda pendiente hasta que otra persona la apruebe, sobre
 * el mismo riel de `staff_approvals` que el fondo (COPAYNI-73).
 *
 * No se pide importe. Una devolución se paga entera o no se paga: es una transferencia, no un
 * saldo que se va consumiendo. La penalidad del 5 % ya está descontada desde que se calculó al
 * expulsar, así que liberar no significa devolver el 100 % de lo aportado.
 */
@Injectable()
export class ProposeRefundReleaseUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(STAFF_APPROVAL_SETTINGS_RESOLVER)
    private readonly settings: StaffApprovalSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: ProposeRefundReleaseCommand): Promise<StaffApproval> {
    if (!isReleaseReason(command.reasonCode)) {
      throw new ValidationError('Elige un motivo del catálogo', { reasonCode: 'invalid' });
    }
    const note = command.note?.trim() ?? '';
    const frozen = await frozenRefundOf(command.expulsionId, this.query);

    const now = this.clock.now();
    await this.assertNoPending(command.expulsionId, now);
    // El plazo **vigente** (COPAYNI-133): queda en la fila, así que cambiarlo no mueve el de
    // ninguna propuesta que ya espere decisión.
    const { ttlHours } = await this.settings.current();
    const approval = await this.approvals.create({
      id: randomUUID(),
      action: ACTION,
      payload: {
        expulsionId: command.expulsionId,
        amount: frozen.amount,
        currency: frozen.currency,
        reasonCode: command.reasonCode,
        note: note || null,
      },
      status: 'pending',
      proposedBy: command.staff,
      proposedAt: now,
      expiresAt: new Date(now.getTime() + ttlHours * HOUR_MS),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    });
    this.logger.log({
      event: 'delinquency.refund_release_proposed',
      approvalId: approval.id,
      expulsionId: command.expulsionId,
      amount: frozen.amount,
      reasonCode: command.reasonCode,
      staffId: command.staff.staffId,
    });
    return approval;
  }

  private async assertNoPending(expulsionId: string, now: Date): Promise<void> {
    const pending = await this.approvals.list({
      action: ACTION,
      status: 'pending',
      limit: PENDING_SCAN,
      cursor: null,
      now,
    });
    const clash = pending.items.find(
      (approval) => isRefundRelease(approval) && approval.payload.expulsionId === expulsionId,
    );
    if (clash) throw new ReleaseAlreadyPendingError(expulsionId);
  }
}

/** `GET /admin/v1/delinquency/refund-releases`: las propuestas, de la más reciente. */
@Injectable()
export class ListRefundReleaseProposalsUseCase {
  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(filter: {
    status?: ApprovalStatus;
    limit: number;
    cursor: string | null;
  }): Promise<{ items: StaffApproval[]; nextCursor: string | null }> {
    const now = this.clock.now();
    // Solo liberaciones: el riel lo comparten cinco clases de propuesta desde COPAYNI-145.
    const page = await this.approvals.list({ ...filter, action: ACTION, now });
    return {
      items: page.items.map((approval) => ({
        ...approval,
        status: effectiveStatus(approval, now),
      })),
      nextCursor: page.nextCursor,
    };
  }
}

/**
 * Aprueba o rechaza una liberación (COPAYNI-145). Al aprobar **paga la devolución**, y la deuda
 * sigue viva: liberar no es compensar, que es justo lo que el PO decidió evitar.
 *
 * El orden es el del fondo (COPAYNI-73): primero se cierra la propuesta y después se ejecuta, de
 * modo que un rechazo simultáneo no deje una liberación suelta. Si la liberación falla, la
 * propuesta vuelve a pendiente, porque aprobada sin pago sería una mentira en la auditoría.
 *
 * **La transferencia va al final y a propósito.** El registro, la fecha de pago y el asiento se
 * escriben en una transacción; solo si esa transacción fue la que marcó la devolución como pagada
 * se pide la transferencia. Un reintento no vuelve a marcar nada, así que tampoco vuelve a pedir
 * el pago, y el pago en sí es idempotente por (`circleId`, `userId`). Aquí ese cuidado es el
 * ticket entero: un doble disparo cuesta dinero de verdad.
 */
@Injectable()
export class DecideRefundReleaseUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(REFUND_RELEASES) private readonly releases: RefundReleasesPort,
    @Inject(DISBURSEMENTS) private readonly disbursements: DisbursementsPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(props: {
    id: string;
    decision: 'approved' | 'rejected';
    reason: string | null;
    staff: StaffActor;
  }): Promise<StaffApproval> {
    const approval = await this.approvals.find(props.id);
    if (!approval || !isRefundRelease(approval)) throw notFound();
    const now = this.clock.now();
    const status = effectiveStatus(approval, now);
    if (status !== 'pending') throw new ApprovalNotPendingError(status);
    if (sameStaff(approval.proposedBy, props.staff)) throw new SelfApprovalError();
    // Entre proponer y aprobar la devolución pudo pagarse sola, porque alguien cobró la deuda.
    const debt =
      props.decision === 'approved'
        ? await this.assertStillFrozen(approval.payload.expulsionId)
        : null;

    const decided = await this.approvals.decide({
      id: approval.id,
      status: props.decision,
      by: props.staff,
      at: now,
      reason: props.decision === 'rejected' ? props.reason : null,
    });
    if (!decided) {
      const current = await this.approvals.find(approval.id);
      throw new ApprovalNotPendingError(current ? effectiveStatus(current, now) : 'expired');
    }
    if (decided.status !== 'approved' || !isRefundRelease(decided) || !debt) return decided;

    const { expulsionId, amount, currency, reasonCode, note } = decided.payload;
    const { circleId, member } = debt;
    let toPay: Money | null;
    try {
      ({ toPay } = await this.releases.record(
        {
          expulsionId,
          approvalId: decided.id,
          amount: Money.of(amount, currency),
          reasonCode,
          note,
        },
        (released) => refundPaidTransaction({ circleId, userId: member.userId, refund: released }),
      ));
    } catch (error) {
      await this.approvals.reopen(decided.id);
      this.logger.error({
        event: 'delinquency.refund_release_failed',
        approvalId: decided.id,
        expulsionId,
        reason: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    if (toPay) {
      await this.disbursements.refund({ circleId, userId: member.userId, amount: toPay });
    }
    this.logger.log({
      event: 'delinquency.refund_released',
      approvalId: decided.id,
      expulsionId,
      amount,
      reasonCode,
      paid: toPay !== null,
      staffId: props.staff.staffId,
    });
    return decided;
  }

  /**
   * Que siga retenida, con lo de ahora. No se auto-rechaza: se niega la aprobación y la propuesta
   * sigue pendiente, para que una persona decida si la cierra.
   */
  private async assertStillFrozen(expulsionId: string): Promise<StoredDebt> {
    const debt = await this.query.debt(expulsionId);
    if (!debt) throw new NotFoundError('No existe esa deuda', 'DEBT_NOT_FOUND');
    assertFrozen(debt);
    return debt;
  }
}

/**
 * Comprueba que esa deuda tiene una devolución retenida, y si no, dice exactamente por qué no.
 *
 * Los cuatro motivos se distinguen a propósito: «no se puede» a secas obliga a quien atiende el
 * caso a adivinar si falta esperar al cierre, si la persona nunca tuvo devolución o si el dinero
 * ya salió.
 */
function assertFrozen(debt: StoredDebt): void {
  if (debt.cycleState !== 'finished') {
    throw new CircleNotFinishedError(debt.id, debt.cycleState);
  }
  if (!debt.refund) throw new NoRefundToReleaseError(debt.id);
  if (debt.refundedAt) throw new RefundAlreadyPaidError(debt.id);
  if (!debt.refundFrozenAt) throw new RefundNotFrozenError(debt.id);
}

/** La devolución retenida de una deuda, o el error que explica por qué no hay ninguna. */
async function frozenRefundOf(expulsionId: string, query: DelinquencyQueryPort): Promise<Money> {
  const debt = await query.debt(expulsionId);
  if (!debt) throw new NotFoundError('No existe esa deuda', 'DEBT_NOT_FOUND');
  assertFrozen(debt);
  return debt.refund!;
}
