import type { Money } from '../circles/Circle';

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
  breakdown: DebtBreakdown | null;
}
