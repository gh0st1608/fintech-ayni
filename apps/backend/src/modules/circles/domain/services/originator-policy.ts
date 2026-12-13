import { DomainError } from '../../../../shared/errors/app-error';
import { type CircleVisibility } from '../value-objects/circle-visibility';

/** Por qué un usuario todavía no puede originar una junta (COPAYNI-153). */
export const ORIGINATOR_RESTRICTIONS = [
  'clean_record_required',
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
  /** Veces que lo expulsaron de una junta (COPAYNI-163). */
  readonly expulsions: number;
}

export interface OriginatorSettings {
  /**
   * Cuotas consecutivas pagadas sin mora que habilitan a originar (decidido: 6).
   *
   * Una sola cifra para las dos visibilidades, y no un umbral por cada una: lo que el PO decidió
   * el 2026-12-02 es que la privada pide **menos**, no que pida otra cosa, y la regla propuesta en
   * COPAYNI-163 mantiene estas seis cuotas en los dos perfiles. El día que quiera separarlas es
   * una clave más, no otra forma de este tipo.
   */
  readonly minPaidInstallments: number;
  /**
   * Juntas terminadas sin expulsión que pide cada visibilidad (COPAYNI-163).
   *
   * Un valor por visibilidad y no un número con una excepción escrita en el código: así los dos
   * perfiles se leen de configuración, que es lo que pide el ticket, y Riesgo puede mover el de la
   * privada sin desplegar si decide que el grupo no basta como garantía.
   *
   * Es un `Record` completo y no un parcial a propósito: el día que `CIRCLE_VISIBILITIES` gane un
   * tercer valor, esto deja de compilar hasta que alguien decida qué historial pide esa forma de
   * llegar. Con un número suelto y una excepción para `private`, la visibilidad nueva heredaría el
   * umbral de la pública en silencio —o el de la privada, según cómo estuviera escrito el `if`—, y
   * nadie se enteraría de que nunca lo decidió.
   */
  readonly minCompletedCircles: Readonly<Record<CircleVisibility, number>>;
  /**
   * Expulsiones que se toleran al abrir una junta, de cualquier visibilidad (COPAYNI-163).
   *
   * Una sola cifra y no una por visibilidad: la privada pide **menos historial**, no menos
   * conducta. El argumento de la épica es que el grupo conoce a quien invita y responde por él, y
   * eso explica perdonar la junta terminada; no explica perdonar que la plataforma ya haya tenido
   * que echar a esa persona de una junta, porque quien paga esa factura es el fondo de garantía y
   * no el grupo.
   *
   * Es una clave y no un cero cableado por la misma razón que el umbral privado: el PO dejó la
   * regla escrita y Riesgo puede querer tolerar una expulsión antigua sin desplegar.
   */
  readonly maxExpulsions: number;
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
 * La segunda decisión es la que llega aquí con COPAYNI-163, y por eso la visibilidad es un
 * argumento y no un valor por omisión: cada camino que abre una junta tiene que **declarar** cuál
 * está abriendo. Un argumento opcional con `public` por defecto haría que el camino que olvidase
 * pasarla midiera a un originador privado con la vara de la pública —le exigiría una junta
 * terminada que la decisión del PO le perdona—, y eso no falla en ninguna prueba: simplemente
 * bloquea al usuario que esta épica existe para habilitar.
 *
 * Lo que **no** cambia por ser privada: las cuotas sin mora, la ausencia de mora activa —que vive
 * en `assertNotBlocked`, antes de esta puerta— y la identidad verificada. El perfil privado es más
 * ligero, no inexistente: la plataforma mantiene su exposición porque el fondo de garantía
 * responde igual si alguien deja de pagar después de cobrar.
 *
 * Lo que tampoco cambia: **haber sido expulsado cierra las dos** (COPAYNI-163). Se comprueba la
 * primera, antes que el historial de pago, porque es la única de las tres que no se arregla
 * esperando: decirle «te faltan 2 cuotas» a quien nunca va a pasar la puerta sería mandarle a
 * pagar seis meses para volver al mismo sitio.
 *
 * Después, el orden es el de las decisiones: el historial de pago, que es el requisito base y el
 * que la mayoría no cumplirá al principio. Devuelve el motivo, o `null`.
 */
/**
 * Lo que le falta a alguien para abrir una junta, con la cifra exacta (COPAYNI-154).
 *
 * Es el motivo **y** sus dos números, porque la app tiene que escribir «te faltan 2 cuotas» sin
 * recalcular la regla por su cuenta. Un solo sitio los decide: el 422 de `assertCanOriginate` y la
 * respuesta de `GET /circles/origination` salen de aquí, así que no pueden discrepar. Dos copias
 * darían una pantalla que promete «puedes» y un confirmar que responde «todavía no».
 */
export interface OriginatorGap {
  readonly reason: OriginatorRestriction;
  /** El umbral que pide la regla; con `clean_record_required`, las expulsiones que se toleran. */
  readonly required: number;
  /** Lo que la persona tiene hoy, en la misma unidad que `required`. */
  readonly current: number;
}

export function originatorGap(
  profile: OriginatorProfile,
  settings: OriginatorSettings,
  visibility: CircleVisibility,
): OriginatorGap | null {
  if (profile.expulsions > settings.maxExpulsions) {
    return {
      reason: 'clean_record_required',
      required: settings.maxExpulsions,
      current: profile.expulsions,
    };
  }
  if (profile.paidInstallments < settings.minPaidInstallments) {
    return {
      reason: 'payment_history_required',
      required: settings.minPaidInstallments,
      current: profile.paidInstallments,
    };
  }
  const completed = settings.minCompletedCircles[visibility];
  if (profile.completedCircles < completed) {
    return {
      reason: 'completed_circle_required',
      required: completed,
      current: profile.completedCircles,
    };
  }
  return null;
}

export function originatorRestriction(
  profile: OriginatorProfile,
  settings: OriginatorSettings,
  visibility: CircleVisibility,
): OriginatorRestriction | null {
  return originatorGap(profile, settings, visibility)?.reason ?? null;
}

export function assertCanOriginate(
  profile: OriginatorProfile,
  settings: OriginatorSettings,
  visibility: CircleVisibility,
): void {
  const gap = originatorGap(profile, settings, visibility);
  if (gap) throw new OriginateNotAllowedError(gap.reason, gap.required, gap.current);
}
