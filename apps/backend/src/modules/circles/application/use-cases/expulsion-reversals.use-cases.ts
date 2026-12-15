import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  STAFF_APPROVAL_SETTINGS_RESOLVER,
  type StaffApprovalSettingsResolverPort,
} from '../../../parameters/application/approval-settings-resolvers';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { ConflictError, NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import {
  isReversalReason,
  retentionReturnedTransaction,
} from '../../domain/services/expulsion-reversal';
import {
  ApprovalNotPendingError,
  effectiveStatus,
  isExpulsionReversal,
  sameStaff,
  SelfApprovalError,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../domain/staff-approval';
import {
  EXPULSION_REVERSALS,
  TurnAlreadyTakenError,
  type ExpulsionReversalsPort,
} from '../ports/expulsion-reversals.port';
import { STAFF_APPROVALS, type StaffApprovalsPort } from '../ports/staff-approvals.port';
import {
  DELINQUENCY_QUERY,
  type DelinquencyQueryPort,
  type StoredDebt,
} from './admin-delinquency.use-cases';

const ACTION = 'delinquency.expulsion_reversal' as const;
const HOUR_MS = 3_600_000;
/** Cuántas pendientes se revisan al buscar un choque: la bandeja nunca tiene tantas. */
const PENDING_SCAN = 100;

const notFound = (): NotFoundError =>
  new NotFoundError('No existe esa propuesta', 'APPROVAL_NOT_FOUND');

/**
 * El turno ya lo tomó otro miembro (COPAYNI-59), así que no hay dónde reponer al expulsado.
 *
 * Es el límite real de esta operación y por eso se dice con todas las letras: el turno es de quien
 * lo tomó, y quitárselo para deshacer un error de Ayni sería cambiar una injusticia por otra.
 */
export class TurnTakenError extends ConflictError {
  constructor(expulsionId: string, position: number) {
    super(
      'TURN_ALREADY_TAKEN',
      `Otro miembro ya tomó el turno ${String(position)}: la expulsión no se puede revertir`,
      { expulsionId, position: String(position) },
    );
  }
}

/** La junta ya cerró: repartió sus pozos y liquidó las devoluciones. */
export class CircleAlreadyFinishedError extends ConflictError {
  constructor(expulsionId: string, state: string) {
    super(
      'CIRCLE_ALREADY_FINISHED',
      'La junta ya cerró y se liquidó: reponer a un miembro cambiaría pozos ya repartidos',
      { expulsionId, cycleState: state },
    );
  }
}

/** Esa expulsión ya se revirtió: no hay nada que deshacer dos veces. */
export class ExpulsionAlreadyRevertedError extends ConflictError {
  constructor(expulsionId: string) {
    super('EXPULSION_ALREADY_REVERTED', 'Esa expulsión ya se revirtió', { expulsionId });
  }
}

/**
 * La deuda de esa expulsión ya se cobró o se cerró por quita.
 *
 * Revertir después descuadraría lo contable: el cobro ya entró al fondo como `debt_recovered`, y
 * la quita ya se registró como deuda que se dejó de cobrar. Deshacer la expulsión dejaría esos
 * movimientos apuntando a algo que oficialmente no pasó.
 */
export class DebtAlreadyClosedError extends ConflictError {
  constructor(expulsionId: string, how: 'settled' | 'written_off') {
    super(
      'DEBT_ALREADY_CLOSED',
      how === 'settled'
        ? 'Esa deuda ya se cobró: revertir la expulsión dejaría el cobro sin causa'
        : 'Esa deuda ya se cerró por quita: revertir dejaría la quita sin causa',
      { expulsionId, how },
    );
  }
}

/** Esa cuota ya no está impaga: alguien la pagó, así que la expulsión perdió su causa a mano. */
export class NoDefaultedInstallmentError extends ConflictError {
  constructor(expulsionId: string) {
    super(
      'NO_DEFAULTED_INSTALLMENT',
      'No queda ninguna cuota impaga de esa expulsión que devolver a cobrable',
      { expulsionId },
    );
  }
}

/** Esa expulsión ya tiene una reversión esperando decisión. */
export class ReversalAlreadyPendingError extends ConflictError {
  constructor(expulsionId: string) {
    super('REVERSAL_PROPOSAL_PENDING', 'Esa expulsión ya tiene una reversión pendiente', {
      expulsionId,
    });
  }
}

export interface ProposeExpulsionReversalCommand {
  expulsionId: string;
  reasonCode: string;
  note?: string;
  staff: StaffActor;
}

/**
 * `POST /admin/v1/delinquency/expulsions/:expulsionId/reversal` (COPAYNI-146): propone revertir la
 * expulsión. **No deshace nada**: queda pendiente hasta que otra persona la apruebe, sobre el
 * mismo riel de `staff_approvals` que el fondo (COPAYNI-73).
 *
 * No se eligen importes ni efectos: lo que se deshace lo determina la expulsión. Lo único que
 * aporta quien propone es el motivo del catálogo y la nota.
 */
@Injectable()
export class ProposeExpulsionReversalUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(STAFF_APPROVAL_SETTINGS_RESOLVER)
    private readonly settings: StaffApprovalSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: ProposeExpulsionReversalCommand): Promise<StaffApproval> {
    if (!isReversalReason(command.reasonCode)) {
      throw new ValidationError('Elige un motivo del catálogo', { reasonCode: 'invalid' });
    }
    const note = command.note?.trim() ?? '';
    const debt = await this.debtOf(command.expulsionId);
    assertReversible(debt);

    const now = this.clock.now();
    await this.assertNoPending(command.expulsionId, now);
    const { ttlHours } = await this.settings.current();
    const approval = await this.approvals.create({
      id: randomUUID(),
      action: ACTION,
      payload: {
        expulsionId: command.expulsionId,
        installmentId: debt.installmentId!,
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
      event: 'delinquency.expulsion_reversal_proposed',
      approvalId: approval.id,
      expulsionId: command.expulsionId,
      reasonCode: command.reasonCode,
      staffId: command.staff.staffId,
    });
    return approval;
  }

  private async debtOf(expulsionId: string): Promise<StoredDebt> {
    const debt = await this.query.debt(expulsionId);
    if (!debt) throw new NotFoundError('No existe esa expulsión', 'DEBT_NOT_FOUND');
    return debt;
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
      (approval) => isExpulsionReversal(approval) && approval.payload.expulsionId === expulsionId,
    );
    if (clash) throw new ReversalAlreadyPendingError(expulsionId);
  }
}

/** `GET /admin/v1/delinquency/expulsion-reversals`: las propuestas, de la más reciente. */
@Injectable()
export class ListExpulsionReversalProposalsUseCase {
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
    // Solo reversiones: el riel lo comparten seis clases de propuesta desde COPAYNI-146.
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
 * Aprueba o rechaza una reversión (COPAYNI-146). Al aprobar **deshace la expulsión**: el miembro
 * vuelve con su turno, su deuda deja de existir y de bloquear, la cuota vuelve a cobrable y, si la
 * había, su retención vuelve del fondo.
 *
 * El orden es el del fondo (COPAYNI-73): primero se cierra la propuesta y después se ejecuta, de
 * modo que un rechazo simultáneo no deje una reversión suelta. Si la reversión falla —y el caso
 * esperable es que el turno se haya ocupado entre medias—, la propuesta vuelve a pendiente, porque
 * aprobada sin aplicar sería una mentira en la auditoría.
 */
@Injectable()
export class DecideExpulsionReversalUseCase {
  private readonly logger = new Logger('Delinquency');

  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(EXPULSION_REVERSALS) private readonly reversals: ExpulsionReversalsPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(props: {
    id: string;
    decision: 'approved' | 'rejected';
    reason: string | null;
    staff: StaffActor;
  }): Promise<StaffApproval> {
    const approval = await this.approvals.find(props.id);
    if (!approval || !isExpulsionReversal(approval)) throw notFound();
    const now = this.clock.now();
    const status = effectiveStatus(approval, now);
    if (status !== 'pending') throw new ApprovalNotPendingError(status);
    if (sameStaff(approval.proposedBy, props.staff)) throw new SelfApprovalError();
    // Entre proponer y aprobar el ciclo pudo avanzar: tomar el turno, cerrar la junta o cobrar.
    const debt =
      props.decision === 'approved'
        ? await this.assertStillReversible(approval.payload.expulsionId)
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
    if (decided.status !== 'approved' || !isExpulsionReversal(decided) || !debt) return decided;

    const { expulsionId, reasonCode, note } = decided.payload;
    const { circleId, member, retentionApplied } = debt;
    let applied: boolean;
    try {
      ({ applied } = await this.reversals.record(
        {
          expulsionId,
          approvalId: decided.id,
          // La cuota de ahora, no la de la propuesta: si se pagó y se generó otra, la que hay que
          // devolver a cobrable es la que sigue impaga.
          installmentId: debt.installmentId!,
          reasonCode,
          note,
        },
        retentionReturnedTransaction({
          circleId,
          userId: member.userId,
          retention: retentionApplied,
        }),
      ));
    } catch (error) {
      await this.approvals.reopen(decided.id);
      this.logger.error({
        event: 'delinquency.expulsion_reversal_failed',
        approvalId: decided.id,
        expulsionId,
        reason: error instanceof Error ? error.message : String(error),
      });
      if (error instanceof TurnAlreadyTakenError) {
        throw new TurnTakenError(expulsionId, error.position);
      }
      throw error;
    }
    this.logger.log({
      event: 'delinquency.expulsion_reverted',
      approvalId: decided.id,
      expulsionId,
      userId: member.userId,
      circleId,
      position: debt.position,
      retentionReturned: retentionApplied.amount,
      reasonCode,
      applied,
      staffId: props.staff.staffId,
    });
    return decided;
  }

  private async assertStillReversible(expulsionId: string): Promise<StoredDebt> {
    const debt = await this.query.debt(expulsionId);
    if (!debt) throw new NotFoundError('No existe esa expulsión', 'DEBT_NOT_FOUND');
    assertReversible(debt);
    return debt;
  }
}

/**
 * Comprueba que esa expulsión se puede revertir, y si no, dice exactamente por qué no.
 *
 * Los motivos se distinguen a propósito. Dos de ellos son límites duros —el turno tomado y la
 * junta cerrada— y los otros dicen que alguien ya resolvió el caso por otra vía; «no se puede» a
 * secas obligaría a quien atiende a adivinar cuál.
 */
function assertReversible(debt: StoredDebt): void {
  if (debt.revertedAt) throw new ExpulsionAlreadyRevertedError(debt.id);
  if (debt.turnTaken) throw new TurnTakenError(debt.id, debt.position);
  if (debt.cycleState === 'finished')
    throw new CircleAlreadyFinishedError(debt.id, debt.cycleState);
  if (debt.settledAt) throw new DebtAlreadyClosedError(debt.id, 'settled');
  if (debt.writtenOffAt) throw new DebtAlreadyClosedError(debt.id, 'written_off');
  if (!debt.installmentId) throw new NoDefaultedInstallmentError(debt.id);
}
