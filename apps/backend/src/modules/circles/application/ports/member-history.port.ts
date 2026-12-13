import { type InstallmentRecord } from '../../domain/services/payment-streak';

export const MEMBER_HISTORY = Symbol('MEMBER_HISTORY');

/** Historial de pago del usuario, que decide su confianza (COPAYNI-60, R18). */
export interface MemberHistoryPort {
  /** Círculos que terminaron con el usuario como miembro, sin haber sido expulsado. */
  completedCirclesOf(userId: string): Promise<number>;
  /**
   * Veces que al usuario lo expulsaron de una junta (COPAYNI-163).
   *
   * Se cuenta aparte y no se deduce de `completedCirclesOf`: allí una expulsión solo deja de
   * sumar, así que quien terminó otra junta limpia queda indistinguible de quien nunca fue
   * expulsado. Para una puerta que pide **no haber sido expulsado** eso no sirve.
   *
   * Cuenta expulsiones, no juntas terminadas: a quien echan, la junta sigue sin él.
   */
  expulsionsOf(userId: string): Promise<number>;
  /**
   * Todas las cuotas del usuario, con el día de pago en `timeZone`, para la racha que habilita a
   * originar (COPAYNI-153).
   *
   * **Incluye las membresías expulsadas**, y es la diferencia con `installmentHistoryOf` de
   * `PaymentsQueryPort`, que las excluye porque alimenta el icono de racha de Home y allí mostrar
   * las cuotas de una junta de la que te echaron no tendría sentido. Aquí se decide un permiso: si
   * la expulsión borrara las cuotas impagadas que la causaron, dejar de pagar hasta ser expulsado
   * **mejoraría** el perfil, que es exactamente lo contrario de lo que mide la regla.
   */
  installmentsOf(userId: string, timeZone: string): Promise<InstallmentRecord[]>;
}
