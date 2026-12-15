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
  /** Quitado de la deuda (COPAYNI-144); `null` donde no hay deuda que quitar. Tampoco descontado. */
  writtenOff: Money | null;
  /** Cerrada por quita, que no es lo mismo que saldada; `null` si no lo está. */
  writtenOffAt: Date | null;
  /**
   * Devolución retenida porque su dueño todavía debe (opción X); `null` si no lo está. En la vista
   * de devoluciones separa la retenida de la que sencillamente aún no vence porque la junta sigue
   * en curso: las dos salen sin `settledAt` y no significan lo mismo.
   */
  refundFrozenAt: Date | null;
  /**
   * La expulsión se revirtió (COPAYNI-146); `null` si sigue en pie. La fila no desaparece —ocurrió,
   * y su rastro importa— pero ya no hay nada que cobrar ni que devolver, y por eso no suma.
   */
  revertedAt: Date | null;
  /** Deuda saldada o devolución pagada; `null` si sigue pendiente. */
  settledAt: Date | null;
  graceEndsOn: string | null;
}

export interface DelinquencyPage {
  items: DelinquencyItem[];
  nextCursor: string | null;
  /** Pendiente por moneda en toda la vista, ya neto de condonaciones y quitas. */
  pending: Money[];
  /** Total propio de quitas por moneda (COPAYNI-144); vacío si no hubo. */
  writtenOff: Money[];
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
  /** Lo quitado de la deuda (COPAYNI-144), cero si no hubo. */
  writtenOff: Money;
  /** `total - waived - writtenOff`: lo que queda por cobrar. */
  outstanding: Money;
  /** Cada condonación con su motivo y su aprobador, de la más reciente. */
  waivers: LateFeeWaiver[];
  /** Cada quita con su motivo y su aprobador, de la más reciente. */
  writeOffs: DebtWriteOff[];
  /** La deuda quedó cerrada por quita: no se cobra ni bloquea unirse a otra junta. */
  closedByWriteOff: boolean;
  /** Lo que aportó; `null` si ya había cobrado el pozo y por tanto no tiene devolución. */
  paid: Money | null;
  /** Su devolución, ya neta de la penalidad; `null` si ya había cobrado. */
  refund: Money | null;
  /**
   * Retenida por esta misma deuda y sin pagar (opción X); `null` si no hay nada retenido. Cobrar
   * la deuda la libera sola: no hace falta que nadie apruebe nada para que salga.
   */
  frozenRefund: Money | null;
  /** Las liberaciones manuales de esa devolución (COPAYNI-145). Como mucho hay una. */
  refundReleases: RefundRelease[];
  /** Cuándo se revirtió la expulsión (COPAYNI-146); `null` si sigue en pie. */
  revertedAt: Date | null;
  /**
   * Si la expulsión se puede revertir y, si no, qué lo impide. Lo decide el backend con las mismas
   * condiciones que comprueba al proponer, para que la pantalla no las duplique ni las adivine.
   */
  reversible: { can: boolean; blockedBy: ReversalBlocker | null };
  /** La reversión, si se aplicó. Como mucho hay una. */
  expulsionReversals: ExpulsionReversal[];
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

/**
 * Por qué esa deuda no se va a cobrar (COPAYNI-144). Catálogo propio y no el de las condonaciones:
 * allí se excepciona un cargo que no debió aplicarse, aquí se cierra un cobro que no va a ocurrir.
 */
export const WRITE_OFF_REASONS = [
  'unlocatable',
  'cost_exceeds_debt',
  'settlement_agreement',
  'ayni_error',
  'legal_resolution',
] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];

export const WRITE_OFF_REASON_LABELS: Record<WriteOffReason, string> = {
  unlocatable: 'Ilocalizable',
  cost_exceeds_debt: 'Cuesta más que la deuda',
  settlement_agreement: 'Acuerdo por menos',
  ayni_error: 'Error de Ayni',
  legal_resolution: 'Resolución o concurso',
};

/** Una quita ya registrada: lo que un revisor tiene que poder leer. */
export interface DebtWriteOff {
  id: string;
  /** La propuesta que la autorizó. */
  approvalId: string;
  amount: Money;
  reasonCode: WriteOffReason;
  note: string | null;
  createdAt: Date;
  /** Quién la aprobó. */
  approvedBy: string | null;
}

/** Una propuesta de quita esperando decisión, o ya decidida. */
export interface DebtWriteOffProposal {
  id: string;
  /** Nulo solo si el riel devolviera otra clase de propuesta; el listado filtra por acción. */
  writeOff: {
    expulsionId: string;
    amount: Money;
    reasonCode: WriteOffReason;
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

export interface DebtWriteOffProposalsPage {
  items: DebtWriteOffProposal[];
  nextCursor: string | null;
}

/** Lo que se envía al proponer una quita. El importe va en unidades menores. */
export interface DebtWriteOffInput {
  expulsionId: string;
  amount: number;
  reasonCode: WriteOffReason;
  note: string | null;
}

/**
 * El piso de la penalidad de devolución que fijó el PO (R20), en bps.
 *
 * Se repite aquí para poder **anticipar** el techo de una quita en la pantalla. Quien decide sigue
 * siendo el backend: esto solo evita ofrecer un importe que va a rebotar.
 */
export const REFUND_PENALTY_FLOOR_BPS = 500;

/**
 * Hasta cuánto se puede quitar de esa deuda: el saldo, o menos si la devolución congelada ya
 * recupera más de lo que el piso permite (COPAYNI-144).
 *
 * Quien ya cobró el pozo no tiene devolución que inflar, así que su techo es el saldo entero.
 */
export function writeOffCeiling(detail: DebtDetail): Money {
  const { outstanding, paid, refund } = detail;
  if (!paid || !refund) return outstanding;
  const penalty = Math.round((paid.amount * REFUND_PENALTY_FLOOR_BPS) / 10_000);
  const byFloor = paid.amount - penalty - refund.amount + outstanding.amount;
  return {
    amount: Math.max(0, Math.min(byFloor, outstanding.amount)),
    currency: outstanding.currency,
  };
}

/**
 * Por qué se libera una devolución retenida pese a la deuda viva (COPAYNI-145). Catálogo propio:
 * no se mezcla con el de las quitas, porque liberar no cancela nada de lo que se debe.
 */
export const RELEASE_REASONS = [
  'debt_written_off',
  'gateway_failure',
  'legal_resolution',
  'settlement_agreement',
  'ayni_error',
] as const;
export type ReleaseReason = (typeof RELEASE_REASONS)[number];

export const RELEASE_REASON_LABELS: Record<ReleaseReason, string> = {
  debt_written_off: 'La deuda se cerró por quita',
  gateway_failure: 'Fallo de la pasarela',
  legal_resolution: 'Resolución o concurso',
  settlement_agreement: 'Acuerdo de pago',
  ayni_error: 'Error de Ayni',
};

/** Una liberación ya registrada: lo que un revisor tiene que poder leer. */
export interface RefundRelease {
  id: string;
  /** La propuesta que la autorizó. */
  approvalId: string;
  amount: Money;
  reasonCode: ReleaseReason;
  note: string | null;
  createdAt: Date;
  /** Quién la aprobó. */
  approvedBy: string | null;
}

/** Una propuesta de liberación esperando decisión, o ya decidida. */
export interface RefundReleaseProposal {
  id: string;
  /** Nulo solo si el riel devolviera otra clase de propuesta; el listado filtra por acción. */
  release: {
    expulsionId: string;
    amount: Money;
    reasonCode: ReleaseReason;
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

export interface RefundReleaseProposalsPage {
  items: RefundReleaseProposal[];
  nextCursor: string | null;
}

/**
 * Lo que se envía al proponer una liberación: **sin importe**. Se paga la devolución retenida
 * entera, porque es una transferencia y no un saldo que se vaya consumiendo.
 */
export interface RefundReleaseInput {
  expulsionId: string;
  reasonCode: ReleaseReason;
  note: string | null;
}

/**
 * Por qué la expulsión no debió ocurrir (COPAYNI-146). Catálogo propio: aquí no se excepciona una
 * regla de dinero, se reconoce que el cobro falló por algo ajeno al miembro.
 */
export const REVERSAL_REASONS = [
  'gateway_outage',
  'payment_in_transit',
  'grace_on_holiday',
  'ayni_error',
  'legal_resolution',
] as const;
export type ReversalReason = (typeof REVERSAL_REASONS)[number];

export const REVERSAL_REASON_LABELS: Record<ReversalReason, string> = {
  gateway_outage: 'Caída de la pasarela',
  payment_in_transit: 'El pago estaba en camino',
  grace_on_holiday: 'La gracia venció en feriado',
  ayni_error: 'Error de Ayni',
  legal_resolution: 'Resolución o acuerdo',
};

/** Lo que impide revertir, en el orden en que el backend lo comprueba. */
export const REVERSAL_BLOCKERS = [
  'already_reverted',
  'turn_taken',
  'circle_finished',
  'debt_settled',
  'debt_written_off',
  'no_defaulted_installment',
] as const;
export type ReversalBlocker = (typeof REVERSAL_BLOCKERS)[number];

export const REVERSAL_BLOCKER_LABELS: Record<ReversalBlocker, string> = {
  already_reverted: 'Esta expulsión ya se revirtió',
  turn_taken: 'Otro miembro ya tomó ese turno',
  circle_finished: 'La junta ya cerró y se liquidó',
  debt_settled: 'La deuda ya se cobró',
  debt_written_off: 'La deuda ya se cerró por quita',
  no_defaulted_installment: 'No queda cuota impaga que devolver a cobrable',
};

/** Una reversión ya aplicada: lo que un revisor tiene que poder leer. */
export interface ExpulsionReversal {
  id: string;
  /** La propuesta que la autorizó. */
  approvalId: string;
  /** La cuota que volvió a ser cobrable. */
  installmentId: string;
  reasonCode: ReversalReason;
  note: string | null;
  /** La retención que volvió del fondo; `null` si no había cobrado su pozo. */
  retentionReturned: Money | null;
  createdAt: Date;
  /** Quién la aprobó. */
  approvedBy: string | null;
}

/** Una propuesta de reversión esperando decisión, o ya decidida. */
export interface ExpulsionReversalProposal {
  id: string;
  /** Nulo solo si el riel devolviera otra clase de propuesta; el listado filtra por acción. */
  reversal: {
    expulsionId: string;
    installmentId: string;
    reasonCode: ReversalReason;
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

export interface ExpulsionReversalProposalsPage {
  items: ExpulsionReversalProposal[];
  nextCursor: string | null;
}

/**
 * Lo que se envía al proponer una reversión: **solo el porqué**. No hay importes ni efectos que
 * elegir, porque lo que se deshace lo determina la expulsión.
 */
export interface ExpulsionReversalInput {
  expulsionId: string;
  reasonCode: ReversalReason;
  note: string | null;
}
