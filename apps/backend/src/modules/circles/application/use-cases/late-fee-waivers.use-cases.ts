import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  STAFF_APPROVAL_SETTINGS_RESOLVER,
  type StaffApprovalSettingsResolverPort,
} from '../../../parameters/application/approval-settings-resolvers';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { Money } from '../../../../shared/domain/value-objects/money';
import { ConflictError, NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import {
  assertWaivable,
  isWaiverReason,
  waivableLateFee,
} from '../../domain/services/late-fee-waiver';
import {
  ApprovalNotPendingError,
  effectiveStatus,
  isLateFeeWaiver,
  sameStaff,
  SelfApprovalError,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../domain/staff-approval';
import {
  DELINQUENCY_WAIVERS,
  type DelinquencyWaiversPort,
} from '../ports/delinquency-waivers.port';
import { STAFF_APPROVALS, type StaffApprovalsPort } from '../ports/staff-approvals.port';
import { DELINQUENCY_QUERY, type DelinquencyQueryPort } from './admin-delinquency.use-cases';

const ACTION = 'delinquency.late_fee_waiver' as const;
const HOUR_MS = 3_600_000;
/** Cuántas pendientes se revisan al buscar un choque: la bandeja nunca tiene tantas. */
const PENDING_SCAN = 100;

const notFound = (): NotFoundError =>
  new NotFoundError('No existe esa propuesta', 'APPROVAL_NOT_FOUND');

/** Esa deuda ya se saldó: no hay cargo pendiente que condonar. */
export class DebtAlreadySettledError extends ConflictError {
  constructor(expulsionId: string) {
    super('DEBT_ALREADY_SETTLED', 'Esa deuda ya está saldada: no queda cargo que condonar', {
      expulsionId,
    });
  }
}

/**
 * Esa deuda ya tiene una condonación esperando decisión.
 *
 * Dos pendientes a la vez podrían sumar más que el cargo, porque cada una se comprueba contra lo
 * **aprobado** y ninguna ve a la otra. Se resuelve la anterior y después se propone otra.
 */
export class WaiverAlreadyPendingError extends ConflictError {
  constructor(expulsionId: string) {
    super('WAIVER_PROPOSAL_PENDING', 'Esa deuda ya tiene una condonación pendiente', {
      expulsionId,
    });
  }
}

export interface ProposeLateFeeWaiverCommand {
  expulsionId: string;
  /** Unidades menores. La moneda no se pide: es la de la deuda. */
  amount: number;
  reasonCode: string;
  note?: string;
  staff: StaffActor;
}

/**
 * `POST /admin/v1/delinquency/debts/:expulsionId/late-fee-waivers` (COPAYNI-143): propone condonar
 * el cargo por mora, entero o en parte. **No cambia la deuda**: queda pendiente hasta que otra
 * persona la apruebe, sobre el mismo riel de `staff_approvals` que el fondo (COPAYNI-73).
 */
@Injectable()
export class ProposeLateFeeWaiverUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(DELINQUENCY_WAIVERS) private readonly waivers: DelinquencyWaiversPort,
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(STAFF_APPROVAL_SETTINGS_RESOLVER)
    private readonly settings: StaffApprovalSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: ProposeLateFeeWaiverCommand): Promise<StaffApproval> {
    if (!isWaiverReason(command.reasonCode)) {
      throw new ValidationError('Elige un motivo del catálogo', { reasonCode: 'invalid' });
    }
    if (!Number.isSafeInteger(command.amount)) {
      throw new ValidationError('El importe no es válido', { amount: 'invalid' });
    }
    const note = command.note?.trim() ?? '';
    const available = await this.availableFor(command.expulsionId);
    const amount = Money.of(command.amount, available.currency);
    // El techo se comprueba al proponer **y** al aprobar: entre las dos cosas puede aprobarse otra
    // condonación sobre la misma deuda y dejar esta sin margen.
    assertWaivable(amount, available);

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
        amount: amount.amount,
        currency: amount.currency,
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
      event: 'delinquency.late_fee_waiver_proposed',
      approvalId: approval.id,
      expulsionId: command.expulsionId,
      amount: amount.amount,
      reasonCode: command.reasonCode,
      staffId: command.staff.staffId,
    });
    return approval;
  }

  /** Lo que todavía se puede condonar de esa deuda, o el error que lo impide. */
  private async availableFor(expulsionId: string): Promise<Money> {
    const debt = await this.query.debt(expulsionId);
    if (!debt) throw new NotFoundError('No existe esa deuda', 'DEBT_NOT_FOUND');
    if (debt.settledAt) throw new DebtAlreadySettledError(expulsionId);
    const waived = await this.waivers.waivedFor(expulsionId);
    return waivableLateFee(debt.lateFee, waived ?? Money.zero(debt.lateFee.currency));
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
      (approval) => isLateFeeWaiver(approval) && approval.payload.expulsionId === expulsionId,
    );
    if (clash) throw new WaiverAlreadyPendingError(expulsionId);
  }
}

/** `GET /admin/v1/delinquency/late-fee-waivers`: las propuestas, de la más reciente. */
@Injectable()
export class ListLateFeeWaiverProposalsUseCase {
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
    // Solo condonaciones: el riel lo comparten tres clases de propuesta desde COPAYNI-143.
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
 * Aprueba o rechaza una condonación (COPAYNI-143). Al aprobar **la registra**: es el único camino
 * por el que una condonación existe.
 *
 * El orden es el del fondo (COPAYNI-73): primero se cierra la propuesta y después se registra, de
 * modo que un rechazo simultáneo no deje una condonación suelta. Si el registro falla, la
 * propuesta vuelve a pendiente, porque aprobada sin condonación sería una mentira en la auditoría.
 *
 * La idempotencia es de `delinquency_waivers.approval_id`, que es único: reintentar la misma
 * aprobación devuelve la condonación que ya había en vez de crear otra.
 */
@Injectable()
export class DecideLateFeeWaiverUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(DELINQUENCY_WAIVERS) private readonly waivers: DelinquencyWaiversPort,
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(props: {
    id: string;
    decision: 'approved' | 'rejected';
    reason: string | null;
    staff: StaffActor;
  }): Promise<StaffApproval> {
    const approval = await this.approvals.find(props.id);
    if (!approval || !isLateFeeWaiver(approval)) throw notFound();
    const now = this.clock.now();
    const status = effectiveStatus(approval, now);
    if (status !== 'pending') throw new ApprovalNotPendingError(status);
    if (sameStaff(approval.proposedBy, props.staff)) throw new SelfApprovalError();
    if (props.decision === 'approved') await this.assertStillWaivable(approval.payload);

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
    if (decided.status !== 'approved' || !isLateFeeWaiver(decided)) return decided;

    const { expulsionId, amount, currency, reasonCode, note } = decided.payload;
    try {
      await this.waivers.record({
        expulsionId,
        approvalId: decided.id,
        amount: Money.of(amount, currency),
        reasonCode,
        note,
      });
    } catch (error) {
      await this.approvals.reopen(decided.id);
      this.logger.error({
        event: 'delinquency.late_fee_waiver_failed',
        approvalId: decided.id,
        expulsionId,
        reason: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    this.logger.log({
      event: 'delinquency.late_fee_waived',
      approvalId: decided.id,
      expulsionId,
      amount,
      reasonCode,
      staffId: props.staff.staffId,
    });
    return decided;
  }

  /**
   * El techo, otra vez, con lo aprobado de ahora. Entre proponer y aprobar pudo aprobarse otra
   * condonación sobre la misma deuda, o pudo saldarse. No se auto-rechaza: se niega la aprobación
   * y la propuesta sigue pendiente, para que una persona decida si la cierra o la reescribe.
   */
  private async assertStillWaivable(payload: {
    expulsionId: string;
    amount: number;
    currency: string;
  }): Promise<void> {
    const debt = await this.query.debt(payload.expulsionId);
    if (!debt) throw new NotFoundError('No existe esa deuda', 'DEBT_NOT_FOUND');
    if (debt.settledAt) throw new DebtAlreadySettledError(payload.expulsionId);
    const waived = await this.waivers.waivedFor(payload.expulsionId);
    const available = waivableLateFee(debt.lateFee, waived ?? Money.zero(debt.lateFee.currency));
    assertWaivable(Money.of(payload.amount, payload.currency), available);
  }
}
