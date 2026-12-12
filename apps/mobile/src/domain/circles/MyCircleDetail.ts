import type { DuePayment } from '@/domain/payments/PaymentSummary';
import type { Money } from '@/domain/shared/value-objects/Money';

import type { CircleVisibility } from './value-objects/CircleVisibility';
import type { SlotType } from './value-objects/Slot';

/** Estado del ciclo del círculo (docs/api/circles.md, COPAYNI-56). */
export type CircleState =
  'collecting' | 'approving' | 'contributing' | 'paused' | 'cancelled' | 'finished';

/** `paid`: ya cobró; `current`: el turno en curso; `upcoming`: más adelante; `vacant`: sin miembro. */
export type TurnStatus = 'paid' | 'current' | 'upcoming' | 'vacant';

/** Frecuencia de los turnos de una junta (docs/api/circles.md, COPAYNI-100). */
export type Cadence = 'monthly' | 'biweekly' | 'weekly';

/**
 * Las cadencias que **esta** versión de la app sabe dibujar, que es lo que declara en la
 * cabecera `x-ayni-cadences` (COPAYNI-115). El servidor solo ofrece las que estén aquí y además
 * habilitadas; sin la cabecera responde únicamente la mensual, que es lo que recibe la app
 * publicada. Quitar una de esta lista deja de pedirla sin tocar nada más.
 */
export const SUPPORTED_CADENCES: readonly Cadence[] = ['monthly', 'biweekly', 'weekly'];

export interface CircleTurn {
  position: number;
  /**
   * Ordinal del turno (1..turnCount). Es lo que lo identifica: en una junta semanal hay cuatro
   * turnos en el mismo mes, así que el mes no identifica ninguno (COPAYNI-117).
   */
  turn: number;
  /** Mes de cobro de ese turno (YYYY-MM). */
  period: string;
  /** Día real de cobro (YYYY-MM-DD), calculado por el servidor. No se deriva del mes. */
  payoutOn: string;
  /** Nombre abreviado ("María R."); `null` si está vacante o sin nombre. */
  memberName: string | null;
  isMe: boolean;
  status: TurnStatus;
}

/** La próxima cuota que el usuario debe en ese círculo. */
export type CircleNextDue = Pick<
  DuePayment,
  'installmentId' | 'period' | 'dueOn' | 'amount' | 'status'
>;

/** Detalle de un círculo para uno de sus miembros (GET /me/circles/:id, COPAYNI-88). */
export interface MyCircleDetail {
  circleId: string;
  state: CircleState;
  payout: Money;
  /** Cuántos turnos tiene la junta, que son sus puestos y sus cuotas. */
  turnCount: number;
  cadence: Cadence;
  startsOn: string;
  /** Día real del primer turno (YYYY-MM-DD). */
  startsOnDate: string;
  endsOn: string;
  /** Día real del último turno (YYYY-MM-DD). */
  endsOnDate: string;
  currentPeriod: string | null;
  /** Turno en curso (1 a `turnCount`); `null` si no empezó (COPAYNI-117). */
  currentTurn: number | null;
  position: number;
  payoutPeriod: string;
  type: SlotType;
  installments: Money[];
  netPayout: Money;
  retention: Money;
  nextDue: CircleNextDue | null;
  turns: CircleTurn[];
  /**
   * Pública o privada (COPAYNI-160). Lo ve el miembro, que ya está dentro: no es un camino por el
   * que alguien pueda encontrar una junta privada.
   */
  visibility: CircleVisibility;
  /**
   * Si esta junta la abrió quien pregunta (COPAYNI-161).
   *
   * Es lo que decide si se le ofrecen las invitaciones: en una privada solo invita quien la
   * abrió. Lo manda el servidor porque la app no tiene forma de saberlo, y adivinarlo acabaría
   * enseñando un camino que termina en 403.
   */
  originatedByMe: boolean;
}
