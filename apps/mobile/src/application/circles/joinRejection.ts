import {
  MemberBlockedError,
  MonthlyLimitExceededError,
  NationalIdRequiredError,
  OpenCircleLimitError,
  ORIGINATE_RESTRICTIONS,
  OriginateNotAllowedError,
  type OriginateRestriction,
  PayoutMethodLimitExceededError,
  PayoutMethodRequiredError,
  TermsOutdatedError,
} from '@/domain/circles/JoinedCircle';
import {
  SlotNoLongerAvailableError,
  SlotNotAllowedError,
} from '@/domain/circles/value-objects/Slot';
import { AppError } from '@/domain/shared/errors/AppError';
import type { DomainError } from '@/domain/shared/errors/DomainError';
import { Money } from '@/domain/shared/value-objects/Money';

/** Rechazos del backend que la pantalla resuelve con una acción concreta. */
const TYPED_ERRORS: Record<string, new (message: string) => DomainError> = {
  NATIONAL_ID_REQUIRED: NationalIdRequiredError,
  MONTHLY_LIMIT_EXCEEDED: MonthlyLimitExceededError,
  PAYOUT_METHOD_REQUIRED: PayoutMethodRequiredError,
  PAYOUT_METHOD_LIMIT_EXCEEDED: PayoutMethodLimitExceededError,
  // El turno ya no se puede tomar: hay que elegir otro en el paso 3, que vuelve a pedir los slots.
  SLOT_TAKEN: SlotNoLongerAvailableError,
  ALREADY_MEMBER: SlotNoLongerAvailableError,
  CIRCLE_ALREADY_STARTED: SlotNoLongerAvailableError,
  // La regla de confianza no le permite ese tipo de turno (COPAYNI-60): elige otro.
  SLOT_NOT_ALLOWED: SlotNotAllowedError,
  // La vacante de un círculo en curso ya no se puede tomar (COPAYNI-59).
  VACANCY_CLOSED: SlotNoLongerAvailableError,
  CIRCLE_NOT_FOUND: SlotNoLongerAvailableError,
};

/** Una cifra de los detalles del error; `null` si no llegó o no es un entero. */
function count(error: AppError, field: string): number | null {
  const raw = error.fieldErrors?.[field];
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
}

/**
 * El motivo recibido, solo si esta versión de la app lo conoce.
 *
 * Un motivo nuevo en el backend tiene que caer en el mensaje genérico, no colarse como literal
 * sin traducción: de lo contrario la pantalla pediría una clave de i18n que no existe.
 */
function restriction(error: AppError): OriginateRestriction | null {
  const reason = error.fieldErrors?.reason;
  return ORIGINATE_RESTRICTIONS.find((known) => known === reason) ?? null;
}

/** Lo que debe el expulsado: el backend lo manda en los detalles del error, en unidades menores. */
function amountDue(error: AppError): Money | null {
  const { amountDue: amount, currency } = error.fieldErrors ?? {};
  if (!amount || !/^\d+$/.test(amount) || !currency) return null;
  try {
    return Money.of(Number(amount), currency);
  } catch {
    return null;
  }
}

/**
 * Traduce un rechazo de la unión al error de dominio que la pantalla sabe resolver.
 *
 * Vive aparte de los casos de uso porque hay **dos** puertas a la misma unión: el flujo de
 * siempre y aceptar una invitación (COPAYNI-162). Entrar por invitación no exime ninguna regla
 * del producto —identidad, tipo de turno, límite mensual—, así que los rechazos son los mismos;
 * tenerlos en dos sitios sería la forma de que una puerta dejara de traducir uno.
 *
 * Devuelve el error recibido sin tocar si no es uno de los conocidos: un fallo de red tiene que
 * llegar a la pantalla como lo que es.
 */
export function joinRejection(error: unknown): unknown {
  if (!(error instanceof AppError)) return error;
  if (error.code === 'VALIDATION_ERROR' && error.fieldErrors?.termsVersion === 'outdated') {
    return new TermsOutdatedError('Join rejected: terms outdated');
  }
  if (error.code === 'MEMBER_BLOCKED') {
    return new MemberBlockedError('Join rejected: MEMBER_BLOCKED', amountDue(error));
  }
  if (error.code === 'MONTHLY_LIMIT_EXCEEDED') {
    // El backend dice qué mes se pasa y en cuánto (COPAYNI-110): se muestra, no se repite un
    // mensaje genérico que obligue a adivinar.
    const { month, excess, currency } = error.fieldErrors ?? {};
    return new MonthlyLimitExceededError(
      'Join rejected: MONTHLY_LIMIT_EXCEEDED',
      month ?? null,
      excess && currency ? Money.of(Number(excess), currency) : null,
    );
  }
  if (error.code === 'ORIGINATE_NOT_ALLOWED') {
    // El backend dice **cuánto** falta y no solo que falta (COPAYNI-154): se muestra la cifra.
    return new OriginateNotAllowedError(
      'Join rejected: ORIGINATE_NOT_ALLOWED',
      restriction(error),
      count(error, 'required'),
      count(error, 'current'),
    );
  }
  if (error.code === 'OPEN_CIRCLE_LIMIT_REACHED') {
    return new OpenCircleLimitError(
      'Join rejected: OPEN_CIRCLE_LIMIT_REACHED',
      count(error, 'limit'),
      count(error, 'current'),
    );
  }
  const TypedError = TYPED_ERRORS[error.code ?? ''];
  return TypedError ? new TypedError(`Join rejected: ${error.code}`) : error;
}
