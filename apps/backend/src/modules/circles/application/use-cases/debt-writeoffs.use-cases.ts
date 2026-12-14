import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  STAFF_APPROVAL_SETTINGS_RESOLVER,
  type StaffApprovalSettingsResolverPort,
} from '../../../parameters/application/approval-settings-resolvers';
import { REFUND_PENALTY_FLOOR_BPS } from '../../../parameters/application/validate-change';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { Money } from '../../../../shared/domain/value-objects/money';
import { ConflictError, NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import {
  assertWriteOffAllowed,
  isWriteOffReason,
  type RefundPosition,
} from '../../domain/services/debt-writeoff';
import {
  ApprovalNotPendingError,
  effectiveStatus,
  isDebtWriteOff,
  sameStaff,
  SelfApprovalError,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../domain/staff-approval';
import { DEBT_WRITEOFFS, type DebtWriteOffsPort } from '../ports/debt-writeoffs.port';
import {
  DELINQUENCY_WAIVERS,
  type DelinquencyWaiversPort,
} from '../ports/delinquency-waivers.port';
import { STAFF_APPROVALS, type StaffApprovalsPort } from '../ports/staff-approvals.port';
import {
  DELINQUENCY_QUERY,
  type DelinquencyQueryPort,
  type StoredDebt,
} from './admin-delinquency.use-cases';

const ACTION = 'delinquency.debt_writeoff' as const;
const HOUR_MS = 3_600_000;
/** Cuántas pendientes se revisan al buscar un choque: la bandeja nunca tiene tantas. */
const PENDING_SCAN = 100;

const notFound = (): NotFoundError =>
  new NotFoundError('No existe esa propuesta', 'APPROVAL_NOT_FOUND');

/** Esa deuda ya se cobró: no queda saldo que quitar. */
export class DebtAlreadyRecoveredError extends ConflictError {
  constructor(expulsionId: string) {
    super('DEBT_ALREADY_SETTLED', 'Esa deuda ya está saldada: no queda saldo que quitar', {
      expulsionId,
    });
  }
}

/** Esa deuda ya se cerró por quita: una segunda quita no tiene sobre qué aplicarse. */
export class DebtAlreadyWrittenOffError extends ConflictError {
  constructor(expulsionId: string) {
    super('DEBT_ALREADY_WRITTEN_OFF', 'Esa deuda ya está cerrada por quita', { expulsionId });
  }
}

/**
 * Esa deuda ya tiene una quita esperando decisión.
 *
 * Dos pendientes a la vez podrían sumar más que el saldo, porque cada una se comprueba contra lo
 * **aprobado** y ninguna ve a la otra. Se resuelve la anterior y después se propone otra.
 */
export class WriteOffAlreadyPendingError extends ConflictError {
  constructor(expulsionId: string) {
    super('WRITEOFF_PROPOSAL_PENDING', 'Esa deuda ya tiene una quita pendiente', { expulsionId });
  }
}

/** El saldo de una deuda y la posición del expulsado frente al piso del 5 %. */
interface WriteOffContext {
  outstanding: Money;
  position: RefundPosition;
}

export interface ProposeDebtWriteOffCommand {
  expulsionId: string;
  /** Unidades menores. La moneda no se pide: es la de la deuda. */
  amount: number;
  reasonCode: string;
  note?: string;
  staff: StaffActor;
}

/**
 * `POST /admin/v1/delinquency/debts/:expulsionId/write-offs` (COPAYNI-144): propone quitar la
 * deuda, entera o en parte. **No cambia el saldo**: queda pendiente hasta que otra persona la
 * apruebe, sobre el mismo riel de `staff_approvals` que el fondo (COPAYNI-73).
 */
@Injectable()
export class ProposeDebtWriteOffUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(DELINQUENCY_WAIVERS) private readonly waivers: DelinquencyWaiversPort,
    @Inject(DEBT_WRITEOFFS) private readonly writeOffs: DebtWriteOffsPort,
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(STAFF_APPROVAL_SETTINGS_RESOLVER)
    private readonly settings: StaffApprovalSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: ProposeDebtWriteOffCommand): Promise<StaffApproval> {
    if (!isWriteOffReason(command.reasonCode)) {
      throw new ValidationError('Elige un motivo del catálogo', { reasonCode: 'invalid' });
    }
    if (!Number.isSafeInteger(command.amount)) {
      throw new ValidationError('El importe no es válido', { amount: 'invalid' });
    }
    const note = command.note?.trim() ?? '';
    const context = await contextOf(command.expulsionId, this.query, this.waivers, this.writeOffs);
    const amount = Money.of(command.amount, context.outstanding.currency);
    // El techo se comprueba al proponer **y** al aprobar: entre las dos cosas puede aprobarse otra
    // excepción sobre la misma deuda y dejar esta sin margen.
    assertWriteOffAllowed({ amount, ...context, floorBps: REFUND_PENALTY_FLOOR_BPS });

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
      event: 'delinquency.debt_writeoff_proposed',
      approvalId: approval.id,
      expulsionId: command.expulsionId,
      amount: amount.amount,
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
      (approval) => isDebtWriteOff(approval) && approval.payload.expulsionId === expulsionId,
    );
    if (clash) throw new WriteOffAlreadyPendingError(expulsionId);
  }
}

/** `GET /admin/v1/delinquency/write-offs`: las propuestas de quita, de la más reciente. */
@Injectable()
export class ListDebtWriteOffProposalsUseCase {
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
    // Solo quitas: el riel lo comparten cuatro clases de propuesta desde COPAYNI-144.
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
 * Aprueba o rechaza una quita (COPAYNI-144). Al aprobar **la registra**, y con ella cierra la deuda
 * si el saldo llega a cero.
 *
 * El orden es el del fondo (COPAYNI-73): primero se cierra la propuesta y después se registra, de
 * modo que un rechazo simultáneo no deje una quita suelta. Si el registro falla, la propuesta
 * vuelve a pendiente, porque aprobada sin quita sería una mentira en la auditoría.
 *
 * La idempotencia es de `debt_writeoffs.approval_id`, que es único: reintentar la misma aprobación
 * devuelve la quita que ya había en vez de crear otra, y no vuelve a cerrar la deuda.
 */
@Injectable()
export class DecideDebtWriteOffUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(DELINQUENCY_WAIVERS) private readonly waivers: DelinquencyWaiversPort,
    @Inject(DEBT_WRITEOFFS) private readonly writeOffs: DebtWriteOffsPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(props: {
    id: string;
    decision: 'approved' | 'rejected';
    reason: string | null;
    staff: StaffActor;
  }): Promise<StaffApproval> {
    const approval = await this.approvals.find(props.id);
    if (!approval || !isDebtWriteOff(approval)) throw notFound();
    const now = this.clock.now();
    const status = effectiveStatus(approval, now);
    if (status !== 'pending') throw new ApprovalNotPendingError(status);
    if (sameStaff(approval.proposedBy, props.staff)) throw new SelfApprovalError();
    if (props.decision === 'approved') await this.assertStillAllowed(approval.payload);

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
    if (decided.status !== 'approved' || !isDebtWriteOff(decided)) return decided;

    const { expulsionId, amount, currency, reasonCode, note } = decided.payload;
    let closedDebt: boolean;
    try {
      ({ closedDebt } = await this.writeOffs.record({
        expulsionId,
        approvalId: decided.id,
        amount: Money.of(amount, currency),
        reasonCode,
        note,
      }));
    } catch (error) {
      await this.approvals.reopen(decided.id);
      this.logger.error({
        event: 'delinquency.debt_writeoff_failed',
        approvalId: decided.id,
        expulsionId,
        reason: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    this.logger.log({
      event: 'delinquency.debt_written_off',
      approvalId: decided.id,
      expulsionId,
      amount,
      reasonCode,
      closedDebt,
      staffId: props.staff.staffId,
    });
    return decided;
  }

  /**
   * El techo, otra vez, con lo aprobado de ahora. Entre proponer y aprobar pudo aprobarse otra
   * excepción sobre la misma deuda, o pudo cobrarse. No se auto-rechaza: se niega la aprobación y
   * la propuesta sigue pendiente, para que una persona decida si la cierra o la reescribe.
   */
  private async assertStillAllowed(payload: {
    expulsionId: string;
    amount: number;
    currency: string;
  }): Promise<void> {
    const context = await contextOf(payload.expulsionId, this.query, this.waivers, this.writeOffs);
    assertWriteOffAllowed({
      amount: Money.of(payload.amount, payload.currency),
      ...context,
      floorBps: REFUND_PENALTY_FLOOR_BPS,
    });
  }
}

/**
 * El saldo y la posición frente al piso, de una sola lectura de la deuda y sus excepciones.
 *
 * Lo comparten proponer y aprobar a propósito: si cada uno calculara el saldo a su manera, el
 * techo que la pantalla ofrece y el que la aprobación exige podrían no ser el mismo número.
 */
async function contextOf(
  expulsionId: string,
  query: DelinquencyQueryPort,
  waivers: DelinquencyWaiversPort,
  writeOffs: DebtWriteOffsPort,
): Promise<WriteOffContext> {
  const debt: StoredDebt | null = await query.debt(expulsionId);
  if (!debt) throw new NotFoundError('No existe esa deuda', 'DEBT_NOT_FOUND');
  if (debt.settledAt) throw new DebtAlreadyRecoveredError(expulsionId);
  if (debt.writtenOffAt) throw new DebtAlreadyWrittenOffError(expulsionId);
  const total = debt.overdue.add(debt.lateFee);
  const zero = Money.zero(total.currency);
  const [waived, writtenOff] = await Promise.all([
    waivers.waivedFor(expulsionId),
    writeOffs.writtenOffFor(expulsionId),
  ]);
  return {
    outstanding: total.subtract(waived ?? zero).subtract(writtenOff ?? zero),
    position: { paid: debt.paid, refund: debt.refund },
  };
}
