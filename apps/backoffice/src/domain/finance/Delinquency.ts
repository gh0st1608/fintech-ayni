import type { Money } from '../circles/Circle';
import type { ApprovalStatus, StaffRef } from './Approval';

/** Vistas de la mora (COPAYNI-94). */
export const DELINQUENCY_VIEWS = ['grace', 'expelled', 'debts', 'refunds'] as const;
export type DelinquencyView = (typeof DELINQUENCY_VIEWS)[number];

export const DELINQUENCY_VIEW_LABELS: Record<DelinquencyView, string> = {
  grace: 'En gracia',
  expelled: 'Expulsados',
  debts: 'Deudas',
  refunds: 'Devoluciones',
};

export interface DelinquencyItem {
  id: string;
  circleId: string;
  /** Nombre enmascarado por el backend. */
  member: { userId: string; name: string | null };
  /** `YYYY-MM`. */
  period: string;
  /** Vencimiento (gracia) o expulsión, `YYYY-MM-DD`. */
  date: string;
  amount: Money;
  lateFee: Money | null;
  /**
   * Cargo condonado (COPAYNI-143); `null` donde no hay cargo que condonar. No está descontado de
   * `lateFee`: el cargo que la regla aplicó se sigue viendo. Lo que ya viene neto es `pending`.
   */
  waived: Money | null;
  /** Deuda saldada o devolución pagada; `null` si sigue pendiente. */
  settledAt: Date | null;
  graceEndsOn: string | null;
}

export interface DelinquencyPage {
  items: DelinquencyItem[];
  nextCursor: string | null;
  /** Pendiente por moneda en toda la vista. */
  pending: Money[];
}
/** Una cuota del desglose de la deuda (COPAYNI-142). */
export interface DebtInstallment {
  /** Ordinal del turno, no un mes: en semanal hay varios turnos en el mismo mes. */
  turn: number;
  /** «Mes 4 · 2027-04-01», ya en la unidad de la cadencia. */
  label: string;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  amount: Money;
  /** Solo la cuota que causó la expulsión devengó cargo. */
  lateFee: Money | null;
}

export interface DebtBreakdown {
  /** Vencidas el día de la expulsión. Al menos una: la que la causó. */
  overdue: DebtInstallment[];
  /** Que aún no vencían. Vacío para quien fue expulsado antes de su turno. */
  upcoming: DebtInstallment[];
  overdueSubtotal: Money;
  upcomingSubtotal: Money;
  /** Capital, sin el cargo y ya sin la retención. */
  principal: Money;
  lateFee: Money;
  /** Lo retenido del pozo, que fue al fondo (COPAYNI-60). */
  retention: Money;
  total: Money;
}

/**
 * El detalle de una deuda (COPAYNI-142).
 *
 * `total` es el que ya mostraba la lista y no cambia. `breakdown` puede venir `null`: el backend
 * no entrega un desglose que no sume ese total, porque invitaría a negociar el pago sobre una
 * cifra equivocada.
 */
export interface DebtDetail {
  id: string;
  circleId: string;
  member: { userId: string; name: string | null };
  period: string;
  /** `YYYY-MM-DD`. */
  expelledOn: string;
  settledAt: Date | null;
  total: Money;
  /** El cargo aplicado, el techo de una condonación: llega aunque no haya desglose. */
  lateFee: Money;
  breakdown: DebtBreakdown | null;
  /** Lo condonado del cargo por mora (COPAYNI-143), cero si no hubo. */
  waived: Money;
  /** `total - waived`: lo que queda por cobrar. */
  outstanding: Money;
  /** Cada condonación con su motivo y su aprobador, de la más reciente. */
  waivers: LateFeeWaiver[];
}

/** Por qué se excepciona la regla (COPAYNI-143). Catálogo cerrado: la nota es aparte. */
export const WAIVER_REASONS = [
  'gateway_failure',
  'ayni_error',
  'goodwill',
  'legal_resolution',
] as const;
export type WaiverReason = (typeof WAIVER_REASONS)[number];

export const WAIVER_REASON_LABELS: Record<WaiverReason, string> = {
  gateway_failure: 'Falló la pasarela',
  ayni_error: 'Error de Ayni',
  goodwill: 'Decisión comercial',
  legal_resolution: 'Resolución o acuerdo',
};

/** Una condonación ya registrada: lo que un revisor tiene que poder leer. */
export interface LateFeeWaiver {
  id: string;
  /** La propuesta que la autorizó. */
  approvalId: string;
  amount: Money;
  reasonCode: WaiverReason;
  note: string | null;
  createdAt: Date;
  /** Quién la aprobó. */
  approvedBy: string | null;
}

/** Una propuesta de condonación esperando decisión, o ya decidida. */
export interface LateFeeWaiverProposal {
  id: string;
  /** Nulo solo si el riel devolviera otra clase de propuesta; el listado filtra por acción. */
  waiver: {
    expulsionId: string;
    amount: Money;
    reasonCode: WaiverReason;
    note: string | null;
  } | null;
  status: ApprovalStatus;
  proposedBy: StaffRef;
  proposedAt: Date;
  expiresAt: Date;
  decidedBy: StaffRef | null;
  decidedAt: Date | null;
  decisionReason: string | null;
}

export interface LateFeeWaiverProposalsPage {
  items: LateFeeWaiverProposal[];
  nextCursor: string | null;
}

/** Lo que se envía al proponer. El importe va en unidades menores, como en el backend. */
export interface LateFeeWaiverInput {
  expulsionId: string;
  amount: number;
  reasonCode: WaiverReason;
  note: string | null;
}
