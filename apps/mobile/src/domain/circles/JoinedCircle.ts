import type { CircleVisibility } from './value-objects/CircleVisibility';
import type { Cadence } from './MyCircleDetail';
import { DomainError } from '@/domain/shared/errors/DomainError';
import type { Money } from '@/domain/shared/value-objects/Money';

import type { SlotType } from './value-objects/Slot';

/** Sin National ID válido no se puede unir (requisito del "Central Bank"; KYC en COPAYNI-47). */
export class NationalIdRequiredError extends DomainError {
  readonly code = 'NATIONAL_ID_REQUIRED';
}

/**
 * Las cuotas que caerían en un mes superan el límite mensual de pay-in del Perfil (R5).
 *
 * El límite se compara contra la **suma del mes**, no contra una cuota (COPAYNI-110): en una
 * junta semanal caen cuatro o cinco cuotas en el mismo mes. El backend informa de qué mes se
 * trata y en cuánto se pasa; `month` y `excess` son `null` si no los envió.
 */
export class MonthlyLimitExceededError extends DomainError {
  readonly code = 'MONTHLY_LIMIT_EXCEEDED';

  constructor(
    message: string,
    /** `YYYY-MM` del mes que se pasa del límite. */
    readonly month: string | null = null,
    readonly excess: Money | null = null,
  ) {
    super(message);
  }
}

/** Falta el método de cobro, o el elegido ya no está disponible. */
export class PayoutMethodRequiredError extends DomainError {
  readonly code = 'PAYOUT_METHOD_REQUIRED';
}

/** El payout supera el límite del método de cobro (p. ej. la tarjeta prepago). */
export class PayoutMethodLimitExceededError extends DomainError {
  readonly code = 'PAYOUT_METHOD_LIMIT_EXCEEDED';
}

/**
 * Fue expulsado de un círculo por impago y todavía no pagó lo vencido más el cargo por mora
 * (COPAYNI-57). `amountDue` es `null` si el backend no lo informó.
 */
export class MemberBlockedError extends DomainError {
  readonly code = 'MEMBER_BLOCKED';

  constructor(
    message: string,
    readonly amountDue: Money | null,
  ) {
    super(message);
  }
}

/**
 * Por qué alguien todavía no puede abrir una junta (COPAYNI-153).
 *
 * Los mismos tres motivos que decide el backend. Están aquí porque cada uno se explica distinto:
 * dos se arreglan esperando y el tercero no, así que un único mensaje genérico mandaría a pagar
 * seis meses a quien nunca va a pasar la puerta.
 */
export const ORIGINATE_RESTRICTIONS = [
  'clean_record_required',
  'payment_history_required',
  'completed_circle_required',
] as const;
export type OriginateRestriction = (typeof ORIGINATE_RESTRICTIONS)[number];

/**
 * No cumple el perfil para abrir una junta (COPAYNI-153/154).
 *
 * `reason` es `null` cuando el backend manda un motivo que esta versión de la app no conoce: se
 * explica en genérico en vez de romper. Por eso el motivo se valida contra la lista y no se
 * confía en el texto recibido. `required` y `current` son las dos cifras de la regla —el umbral y
 * lo que la persona tiene hoy, en la misma unidad— y vienen del backend para que la app pueda
 * escribir «te faltan 2 cuotas» sin recalcular nada; son `null` si no llegaron.
 */
export class OriginateNotAllowedError extends DomainError {
  readonly code = 'ORIGINATE_NOT_ALLOWED';

  constructor(
    message: string,
    readonly reason: OriginateRestriction | null = null,
    readonly required: number | null = null,
    readonly current: number | null = null,
  ) {
    super(message);
  }
}

/**
 * Ya tiene abiertas tantas juntas de esa cesta como el tope permite (COPAYNI-156).
 *
 * Deja de incumplirse sola, en cuanto la junta que ya abrió arranque o se llene, así que el
 * mensaje dice qué esperar y no manda a arreglar nada. `limit` y `current` son `null` si el
 * backend no los informó.
 */
export class OpenCircleLimitError extends DomainError {
  readonly code = 'OPEN_CIRCLE_LIMIT_REACHED';

  constructor(
    message: string,
    readonly limit: number | null = null,
    readonly current: number | null = null,
  ) {
    super(message);
  }
}

/**
 * Para qué se pide la unión (COPAYNI-152). Ausente es el camino de compatibilidad del backend:
 * un `circleId` nulo abre la junta sin atribuirla a nadie, que es lo que hacía la app publicada.
 */
export type JoinIntent = 'join' | 'originate';

/** Lo que se envía para unirse: el círculo ofrecido (o `null`, uno nuevo) y el slot. */
export interface JoinCircleRequest {
  circleId: string | null;
  /**
   * Solo se declara al abrir una junta **privada** (COPAYNI-161).
   *
   * El backend ignora `visibility` si no viene con `originate`, así que declararlo es la única
   * forma de pedir una privada. No se declara en el camino público a propósito: ahí encendería
   * además la puerta de quién puede abrir una junta (COPAYNI-153) y el tope de juntas abiertas
   * por cesta (COPAYNI-156), que hoy ese camino no comprueba. Retirar la compatibilidad es
   * COPAYNI-152, no esta historia, y hacerlo de paso dejaría fuera a cuentas que hoy sí pueden.
   */
  intent?: JoinIntent;
  visibility?: CircleVisibility;
  payout: Money;
  months: number;
  position: number;
  /** Frecuencia elegida (COPAYNI-116); la mensual si falta, que es lo que hacía la app antes. */
  cadence?: Cadence;
  /** Versión de los términos que el usuario aceptó en la confirmación (COPAYNI-86). */
  termsVersion: string;
}

/** Lo que sale del borrador; los términos se agregan al confirmar. */
export type JoinDraftRequest = Omit<JoinCircleRequest, 'termsVersion'>;

/** Los términos cambiaron mientras el usuario confirmaba: hay que aceptar los vigentes. */
export class TermsOutdatedError extends Error {}

/** Unión confirmada por el backend (POST /v1/circles/join). */
export interface JoinedCircle {
  circleId: string;
  /** Mes de inicio del círculo (YYYY-MM). */
  startsOn: string;
  payout: Money;
  months: number;
  position: number;
  /** Mes de cobro (YYYY-MM). */
  payoutPeriod: string;
  type: SlotType;
  /** Una cuota por mes del círculo, en orden. */
  installments: Money[];
  /** Lo que recibe en su mes de cobro. */
  netPayout: Money;
  /** Puesta al día incluida en las cuotas al tomar una vacante (COPAYNI-59); cero si no. */
  catchUp: Money;
  /** Retención del payout que paga sus últimas cuotas (COPAYNI-60); cero si no. */
  retention: Money;
  /** false: era un reintento de una unión ya hecha. */
  created: boolean;
}

/**
 * La primera cuota a pagar y su mes (YYYY-MM). Quien toma una vacante no paga los meses
 * anteriores a su ingreso: sus cuotas empiezan en cero.
 */
export function firstInstallmentOf(
  circle: Pick<JoinedCircle, 'installments' | 'startsOn'>,
): { amount: Money; period: string } | null {
  const index = circle.installments.findIndex((installment) => installment.amount > 0);
  if (index < 0) return null;
  const [year, month] = circle.startsOn.split('-').map(Number);
  const total = year! * 12 + (month! - 1) + index;
  const period = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
  return { amount: circle.installments[index]!, period };
}
