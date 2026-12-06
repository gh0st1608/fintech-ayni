import { DomainError } from '../../../../shared/errors/app-error';

/** Por qué un usuario todavía no puede originar una junta (COPAYNI-153). */
export const ORIGINATOR_RESTRICTIONS = [
  'payment_history_required',
  'completed_circle_required',
] as const;
export type OriginatorRestriction = (typeof ORIGINATOR_RESTRICTIONS)[number];

/** Lo que se sabe del comportamiento del usuario para dejarle abrir una junta. */
export interface OriginatorProfile {
  /** Vencimientos seguidos cumplidos sin mora (`paidInstallmentStreak`). */
  readonly paidInstallments: number;
  /** Juntas que terminó sin ser expulsado. */
  readonly completedCircles: number;
}

export interface OriginatorSettings {
  /** Cuotas consecutivas pagadas sin mora que habilitan a originar (decidido: 6). */
  readonly minPaidInstallments: number;
  /** Juntas terminadas sin expulsión que pide una junta pública (decidido: 1). */
  readonly minCompletedCircles: number;
}

/**
 * No cumple el perfil para originar. Es `DomainError` —422— como `SlotNotAllowedError`: la
 * petición está bien formada y la persona está autenticada; es la regla de negocio la que no se
 * cumple todavía. Un 403 diría «no eres quien puede hacer esto», y aquí sí lo será, más adelante.
 *
 * Los detalles dicen **cuánto falta** y no solo que falta: la app tiene que poder escribir «te
 * faltan 2 cuotas» sin volver a preguntar ni recalcular la regla por su cuenta.
 */
export class OriginateNotAllowedError extends DomainError {
  constructor(reason: OriginatorRestriction, required: number, current: number) {
    super('ORIGINATE_NOT_ALLOWED', 'Todavía no puedes abrir una junta', {
      reason,
      required: String(required),
      current: String(current),
    });
  }
}

/**
 * Quién puede originar una junta (COPAYNI-153), según las dos decisiones del PO del 2026-12-02.
 *
 * 1. **Habilitan 6 cuotas consecutivas pagadas sin mora**, y no juntas terminadas: una junta
 *    mensual de 6 turnos tarda seis meses, así que exigir una terminada dejaría el producto sin
 *    ningún originador posible durante medio año.
 * 2. **Una junta pública exige además una junta terminada sin expulsión.** La privada no, porque
 *    allí la garantía la aporta el grupo que invita (COPAYNI-151).
 *
 * Hoy todas las juntas son públicas —la visibilidad no existe en el modelo todavía—, así que se
 * aplican las dos y el segundo umbral es un parámetro: el día que lleguen las privadas, lo que
 * cambia es qué umbral se le pasa a esta función, no la función.
 *
 * El orden de las comprobaciones es el de las decisiones: primero el historial de pago, que es el
 * requisito base y el que la mayoría no cumplirá al principio. Devuelve el motivo, o `null`.
 */
export function originatorRestriction(
  profile: OriginatorProfile,
  settings: OriginatorSettings,
): OriginatorRestriction | null {
  if (profile.paidInstallments < settings.minPaidInstallments) return 'payment_history_required';
  if (profile.completedCircles < settings.minCompletedCircles) return 'completed_circle_required';
  return null;
}

export function assertCanOriginate(profile: OriginatorProfile, settings: OriginatorSettings): void {
  const restriction = originatorRestriction(profile, settings);
  if (restriction === 'payment_history_required') {
    throw new OriginateNotAllowedError(
      restriction,
      settings.minPaidInstallments,
      profile.paidInstallments,
    );
  }
  if (restriction === 'completed_circle_required') {
    throw new OriginateNotAllowedError(
      restriction,
      settings.minCompletedCircles,
      profile.completedCircles,
    );
  }
}
