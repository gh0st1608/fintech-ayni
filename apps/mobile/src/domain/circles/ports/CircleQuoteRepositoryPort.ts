import type { Money } from '@/domain/shared/value-objects/Money';

import type { CircleVisibility } from '../value-objects/CircleVisibility';
import type { RecommendedCircle } from '../RecommendedCircle';
import type { InstallmentQuote } from '../value-objects/InstallmentOption';
import type { SlotsQuote } from '../value-objects/Slot';
import type { Cadence } from '../MyCircleDetail';

/**
 * Descubrir y cotizar un Game'ya: recomendados (COPAYNI-25), cuotas por duración (COPAYNI-29) y
 * slots (COPAYNI-30).
 */
export interface CircleQuoteRepositoryPort {
  /**
   * Combinaciones cuota × turnos para ese payout. `cadence` pide las de esa frecuencia
   * (COPAYNI-116); sin ella, las mensuales, que es lo que hacía la app antes.
   *
   * Cuando no hay ninguna, trae además los montos cercanos que sí admiten duraciones
   * (COPAYNI-125): sin ellos la pantalla solo puede decir que ese monto no se reparte, que es
   * presentar una decisión de producto como un límite del sistema (COPAYNI-161).
   */
  listInstallmentOptions(
    payout: Money,
    cadence?: Cadence,
    signal?: AbortSignal,
  ): Promise<InstallmentQuote>;
  /**
   * Slots de un círculo con ese payout y esos turnos, ocupados incluidos, con las condiciones
   * reales de la junta. Con `circleId`, los de ese círculo recomendado (COPAYNI-59); si no, los
   * del círculo que asigna el backend.
   */
  listSlots(props: {
    payout: Money;
    turns: number;
    cadence?: Cadence;
    signal?: AbortSignal;
    circleId?: string | null;
    /**
     * Para qué clase de junta se piden (COPAYNI-161); la pública si falta. Con `private` el
     * backend no empareja ninguna junta existente y resuelve la regla de confianza con el perfil
     * privado, así que `selectable` es lo que esa persona podrá tomar de verdad (COPAYNI-168).
     */
    visibility?: CircleVisibility;
  }): Promise<SlotsQuote>;
  /** Círculos abiertos que se le recomiendan al usuario; vacío si no hay. */
  listRecommended(signal?: AbortSignal): Promise<RecommendedCircle[]>;
}
