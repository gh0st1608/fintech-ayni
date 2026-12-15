import { type Cadence } from '../../domain/value-objects/cadence';

/**
 * Regla provisional para elegir el círculo (pending-scope R2), desde la configuración.
 * - `fill_oldest`: el círculo abierto **más cercano** con esas condiciones, que todavía no empezó
 *   y donde el usuario no es miembro. Completa círculos antes de abrir otros, así empiezan antes.
 *   Si no hay, uno nuevo. «Cercano» era «con el pozo exacto» hasta COPAYNI-155, que admite un
 *   margen sobre el pozo para que las cestas vecinas dejen de ser colas aisladas.
 * - `always_new`: siempre uno nuevo.
 *
 * Vive en su propio módulo, y no junto al caso de uso que la estrenó, porque la consultan varios
 * casos de uso y uno de ellos (las cuotas, COPAYNI-125) cerraría un ciclo de imports al tomarla
 * de allí.
 */
export interface CircleAssignmentSettings {
  readonly strategy: 'fill_oldest' | 'always_new';
  /**
   * Cadencias que se pueden crear (`CIRCLE_CADENCES_ENABLED`, COPAYNI-121). Las juntas que ya
   * existen no la consultan: deshabilitar una cadencia impide crear juntas nuevas, no detiene
   * las que están en curso.
   */
  readonly cadences: readonly Cadence[];
  /** Un círculo nuevo empieza este número de meses después del mes actual. */
  readonly startOffsetMonths: number;
  /**
   * Suelo de la ventana de captación, en días (`CIRCLE_MIN_JOIN_WINDOW_DAYS`, COPAYNI-149). Si
   * el arranque que toca no deja al menos estos días para que entre gente, se desplaza un paso
   * más de la cadencia. Cero lo deja apagado y devuelve la fecha de antes.
   *
   * Va en este paquete porque decide, con el desplazamiento, **cuándo** arranca la junta que se
   * le ofrece a alguien, y tiene que resolverse en la misma lectura: tomar el desplazamiento de
   * una versión y la ventana de otra daría una fecha que ninguna de las dos habría producido.
   */
  readonly minJoinWindowDays: number;
  /**
   * Margen del pozo al emparejar, en puntos básicos (`CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS`,
   * COPAYNI-155). Cero exige coincidencia exacta y es el comportamiento anterior.
   *
   * Vive en el mismo paquete que la estrategia porque las dos deciden lo mismo —a qué junta se
   * dirige a alguien— y tienen que resolverse en la misma lectura: una respuesta que mezclara la
   * estrategia de una versión con el margen de otra podría ofrecer una junta que la estrategia
   * no habría elegido.
   */
  readonly matchPayoutToleranceBps: number;
  /**
   * Cómo nace una junta nueva (`CIRCLE_ORIGINATION_MODE`, COPAYNI-157): `immediate` la abre con
   * una sola persona, como hasta ahora; `queue` la hace nacer con todos sus integrantes cuando la
   * cola de su cesta se completa.
   *
   * Va en este paquete por la misma razón que el margen: las tres decisiones responden a «dónde
   * acaba quien quiere una junta», y resolverlas en lecturas distintas permitiría atender una
   * petición con el modo de una versión y la estrategia de otra.
   */
  readonly originationMode: 'immediate' | 'queue';
  /**
   * Cuántas juntas puede tener una persona abiertas a la vez en la misma cesta
   * (`CIRCLE_ORIGINATE_MAX_OPEN_PER_BASKET`, COPAYNI-156). Cero es sin tope.
   *
   * Está en este paquete por lo mismo que las otras tres: decide dónde acaba quien quiere una
   * junta. Y tiene que resolverse con ellas, porque la estrategia es la que determina si alguien
   * llega siquiera a crear una segunda junta de su cesta.
   */
  readonly maxOpenOriginatedPerBasket: number;
  /**
   * Desde qué llenado una junta abierta deja de bloquear su cesta
   * (`CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS`, COPAYNI-156), en puntos básicos sobre sus turnos.
   *
   * Acompaña al tope porque sin él el tope es una cola bloqueada: solo tiene sentido leerlos
   * juntos, y atender una petición con el tope de una versión y el umbral de otra permitiría
   * negar la apertura por un tope que su propio umbral ya habría desbordado.
   */
  readonly overflowFillBps: number;
  /** Zona horaria IANA que define el mes actual. */
  readonly timeZone: string;
}
