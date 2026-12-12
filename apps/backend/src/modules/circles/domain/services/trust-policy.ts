import { DomainError } from '../../../../shared/errors/app-error';
import { type CircleVisibility } from '../value-objects/circle-visibility';
import { type SlotType } from './slot-pricing';

/** Por qué un usuario no puede tomar un tipo de turno (COPAYNI-60). */
export const SLOT_RESTRICTIONS = [
  'trust_required',
  'identity_required',
  'income_required',
] as const;
export type SlotRestriction = (typeof SLOT_RESTRICTIONS)[number];

/** Lo que se sabe del comportamiento y los datos del usuario para darle confianza. */
export interface TrustProfile {
  /** Círculos que terminó sin ser expulsado. */
  readonly completedCircles: number;
  readonly identityVerified: boolean;
  readonly incomeDeclared: boolean;
}

export interface TrustSettings {
  /**
   * Círculos completados sin expulsión que pide Fastest Payout en cada visibilidad (R18,
   * propuesto: 1; configurado hoy: 0).
   *
   * Un valor por visibilidad desde COPAYNI-168, y no un número con una excepción escrita en el
   * código, por la misma razón que en `OriginatorSettings`: así los dos perfiles se leen de
   * configuración, y el día que `CIRCLE_VISIBILITIES` gane un tercer valor esto deja de compilar
   * hasta que alguien decida qué pide esa forma de llegar.
   *
   * El umbral privado existe aparte **aunque hoy los dos valgan 0** porque la decisión de la
   * épica tiene que sobrevivir a que Riesgo suba el público al 1 propuesto en R18. Con una sola
   * cifra, ese cambio dejaría al grupo de COPAYNI-168 sin el turno rápido sin que nadie lo
   * pidiera, y además dejaría el turno más arriesgado de una junta privada fuera del alcance de
   * **quien la abrió**: COPAYNI-163 le perdona la junta terminada para originarla, así que
   * exigírsela para cobrar primero no se la daría a nadie del grupo.
   */
  readonly fastestMinCompletedCircles: Readonly<Record<CircleVisibility, number>>;
  /**
   * Si Lowest Fees exige comprobante de ingresos en cada visibilidad (COPAYNI-168).
   *
   * Es el requisito que una familia de cuentas nuevas no puede cumplir el primer día: no es
   * escribir una cifra, es subir un comprobante (COPAYNI-48). Medido el 2026-12-11, con las
   * proporciones de prueba toda duración deja **un** puesto tomable para una cuenta con solo
   * identidad, así que el primero del grupo entra y el segundo recibe `income_required`.
   *
   * En una junta privada el originador elige a los miembros y los miembros lo conocen: el juicio
   * de la plataforma se sustituye por el del grupo. Lo que **no** se relaja es la identidad
   * verificada, que es la puerta de entrada del producto y no depende de quién invite.
   */
  readonly lowestFeesRequiresIncome: Readonly<Record<CircleVisibility, boolean>>;
}

export class SlotNotAllowedError extends DomainError {
  constructor(reason: SlotRestriction) {
    super('SLOT_NOT_ALLOWED', 'Todavía no puedes tomar ese tipo de turno', { reason });
  }
}

/**
 * Regla de confianza por tipo de turno (pending-scope §3.1, valores propuestos de R18): quien cobra
 * antes tiene más riesgo de dejar de pagar.
 * - Fastest Payout: al menos `fastestMinCompletedCircles` círculos completados sin expulsión.
 * - Lowest Fees: identidad verificada e ingreso declarado.
 * - Highest Return: identidad verificada.
 * Devuelve el motivo si no puede tomarlo, o `null`.
 *
 * **La regla se relaja dentro de una junta privada** (COPAYNI-168, decisión del 2026-12-12): sin
 * eso, una familia de cuentas nuevas no puede llenar la suya a ninguna duración, que es el caso
 * que la épica de juntas privadas existe para habilitar. Lo relajado no está escrito aquí: son
 * los dos umbrales de `TrustSettings`, uno por visibilidad, y este cuerpo solo los consulta.
 *
 * La visibilidad es un argumento **obligatorio** y no un valor por omisión, igual que en
 * `originatorRestriction`: cada camino que ofrece un turno tiene que declarar en qué clase de
 * junta lo ofrece. Con `public` por omisión, el camino que se olvidara de pasarla mediría a un
 * miembro invitado con la vara de los desconocidos —le exigiría el comprobante que la decisión le
 * perdona— y eso no falla en ninguna prueba: solo bloquea al usuario que la épica quiere habilitar.
 */
export function slotRestriction(
  type: SlotType,
  profile: TrustProfile,
  settings: TrustSettings,
  visibility: CircleVisibility,
): SlotRestriction | null {
  if (!profile.identityVerified) return 'identity_required';
  if (
    type === 'fastest_payout' &&
    profile.completedCircles < settings.fastestMinCompletedCircles[visibility]
  ) {
    return 'trust_required';
  }
  if (
    type === 'lowest_fees' &&
    settings.lowestFeesRequiresIncome[visibility] &&
    !profile.incomeDeclared
  ) {
    return 'income_required';
  }
  return null;
}

export function assertSlotAllowed(
  type: SlotType,
  profile: TrustProfile,
  settings: TrustSettings,
  visibility: CircleVisibility,
): void {
  const restriction = slotRestriction(type, profile, settings, visibility);
  if (restriction) throw new SlotNotAllowedError(restriction);
}
