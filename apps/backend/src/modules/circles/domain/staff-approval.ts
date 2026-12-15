import { ConflictError, ForbiddenError } from '../../../shared/errors/app-error';
import { type DebtWriteOffProposal } from './services/debt-writeoff';
import { type LateFeeWaiverProposal } from './services/late-fee-waiver';
import { type ExpulsionReversalProposal } from './services/expulsion-reversal';
import { type RefundReleaseProposal } from './services/refund-release';

/**
 * Doble aprobación ("4-eyes") de lo que mueve dinero (COPAYNI-73). Una persona del personal
 * propone y **otra** aprueba con autenticación reciente; recién entonces se ejecuta. Regla
 * provisional mientras se decide BO6: aplica a los movimientos manuales del fondo de garantía y la
 * pueden proponer y aprobar `finance` y `super_admin`.
 */
export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_ACTIONS = [
  'guarantee_fund.movement',
  /** Publicar una versión de un parámetro de negocio (COPAYNI-137). */
  'business_parameter.version',
  /** Condonar o reducir el cargo por mora de una cuota vencida (COPAYNI-143). */
  'delinquency.late_fee_waiver',
  /** Quita total o parcial de la deuda de un expulsado (COPAYNI-144). */
  'delinquency.debt_writeoff',
  /** Liberar una devolución retenida sin haber cobrado la deuda (COPAYNI-145). */
  'delinquency.refund_release',
  /** Revertir una expulsión causada por un fallo de cobro ajeno al miembro (COPAYNI-146). */
  'delinquency.expulsion_reversal',
] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export const FUND_MOVEMENT_KINDS = ['seed_capital', 'adjustment'] as const;
export type FundMovementKind = (typeof FUND_MOVEMENT_KINDS)[number];

/** Lo que se ejecutará al aprobar: un movimiento del fondo, en unidades menores. */
export interface FundMovementProposal {
  kind: FundMovementKind;
  amount: number;
  currency: string;
  reason: string;
}

/**
 * Lo que se publicará al aprobar: una versión de un parámetro de negocio (COPAYNI-136).
 *
 * El valor viaja como **texto canónico**, la misma gramática que la variable de entorno, para que
 * aprobar no pueda cambiar el significado de lo que se propuso.
 */
export interface ParameterVersionProposal {
  parameterKey: string;
  value: string;
  /** `YYYY-MM-DD` en la zona del negocio: desde cuándo regiría. */
  effectiveFrom: string;
  reason: string;
}

/** Lo que una propuesta lleva, según su acción. */
export type ApprovalPayload =
  | FundMovementProposal
  | ParameterVersionProposal
  | LateFeeWaiverProposal
  | DebtWriteOffProposal
  | RefundReleaseProposal
  | ExpulsionReversalProposal;

export interface StaffActor {
  staffId: string;
  email: string | null;
}

export interface StaffApproval {
  id: string;
  action: ApprovalAction;
  payload: ApprovalPayload;
  status: ApprovalStatus;
  proposedBy: StaffActor;
  proposedAt: Date;
  expiresAt: Date;
  decidedBy: StaffActor | null;
  decidedAt: Date | null;
  /** Motivo del rechazo; `null` si se aprobó o sigue pendiente. */
  decisionReason: string | null;
}

/**
 * Estrecha una propuesta a su carga por la acción. Hace falta desde que el riel lleva dos clases
 * de propuesta (COPAYNI-137): leer `payload` sin comprobar la acción daría el tipo equivocado.
 */
export const isFundMovement = (
  approval: StaffApproval,
): approval is StaffApproval & { payload: FundMovementProposal } =>
  approval.action === 'guarantee_fund.movement';

export const isParameterVersion = (
  approval: StaffApproval,
): approval is StaffApproval & { payload: ParameterVersionProposal } =>
  approval.action === 'business_parameter.version';

export const isLateFeeWaiver = (
  approval: StaffApproval,
): approval is StaffApproval & { payload: LateFeeWaiverProposal } =>
  approval.action === 'delinquency.late_fee_waiver';

export const isDebtWriteOff = (
  approval: StaffApproval,
): approval is StaffApproval & { payload: DebtWriteOffProposal } =>
  approval.action === 'delinquency.debt_writeoff';

export const isRefundRelease = (
  approval: StaffApproval,
): approval is StaffApproval & { payload: RefundReleaseProposal } =>
  approval.action === 'delinquency.refund_release';

export const isExpulsionReversal = (
  approval: StaffApproval,
): approval is StaffApproval & { payload: ExpulsionReversalProposal } =>
  approval.action === 'delinquency.expulsion_reversal';

/** Una pendiente vencida se informa como `expired` aunque nadie la haya cerrado todavía. */
export function effectiveStatus(approval: StaffApproval, now: Date): ApprovalStatus {
  return approval.status === 'pending' && approval.expiresAt <= now ? 'expired' : approval.status;
}

/** Misma persona: mismo id del proveedor o, si ambos lo traen, el mismo email. */
export function sameStaff(a: StaffActor, b: StaffActor): boolean {
  if (a.staffId === b.staffId) return true;
  return a.email !== null && b.email !== null && a.email.toLowerCase() === b.email.toLowerCase();
}

export class ApprovalNotPendingError extends ConflictError {
  constructor(status: ApprovalStatus) {
    super('APPROVAL_NOT_PENDING', 'Esta propuesta ya no está pendiente', { status });
  }
}

export class SelfApprovalError extends ForbiddenError {
  constructor() {
    super('No puedes aprobar ni rechazar una propuesta tuya', 'APPROVAL_SELF_DECISION');
  }
}
