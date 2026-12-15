import { type Money } from '../../../../shared/domain/value-objects/money';
import { type CircleTerms } from '../value-objects/circle-terms';
import { installmentOptions, type OfferedTurns } from './installment-options';

/**
 * Qué se pidió, para decidir qué cuenta como alternativa (COPAYNI-155).
 *
 * El pozo es el que el servidor interpretó —`offeredPayout` lo ajusta al rango y al salto
 * vigentes—, no el que venía escrito en la petición, por la misma razón que `requestedPayout`
 * viaja en la respuesta de los turnos: comparar contra lo escrito daría alternativas de un monto
 * que la persona nunca va a poder pedir.
 */
export interface RequestedBasket {
  readonly payout: Money;
  readonly turns: number;
  readonly cadenceId: string;
}

/**
 * Si una junta abierta sirve como alternativa a lo que se pidió.
 *
 * Tres condiciones, y las tres por un motivo distinto:
 *
 * 1. **El mismo pozo exacto.** Lo que esta historia concentra es la duración, no el monto; estirar
 *    el monto es el margen de emparejamiento, que ya existe y se decide aparte. Sumar las dos aquí
 *    daría alternativas que cambian las dos cosas a la vez y nadie podría explicar cuál se movió.
 * 2. **La misma cadencia.** El criterio es «otra duración», y el propio ticket deja anotado que
 *    los textos de la tarjeta hablan en meses: ofrecer una semanal la describiría mal. Cuando el
 *    copy sepa decir «12 semanas», ampliarlo es quitar esta condición y nada más.
 * 3. **Otra duración, y una que su configuración admita.** La misma duración no es una
 *    alternativa —es la junta que el emparejamiento ya habría encontrado—, y una duración que su
 *    `JoinConfig` no ofrece no se le puede proponer aunque exista la junta.
 *
 * La divisibilidad no se comprueba: la junta existe, así que su pozo ya reparte exacto en sus
 * turnos. Lo que sí se comprueba es que esa duración esté entre las ofrecibles para **este** pozo,
 * que es la misma pregunta que responde la pantalla de la cuota.
 */
export function isAlternativeTo(
  requested: RequestedBasket,
  terms: CircleTerms,
  turns: OfferedTurns,
): boolean {
  return (
    terms.payout.equals(requested.payout) &&
    terms.cadence.id === requested.cadenceId &&
    terms.turns !== requested.turns &&
    installmentOptions(requested.payout, turns, terms.cadence).some(
      (option) => option.turns === terms.turns,
    )
  );
}

/** Una alternativa ya resuelta: la junta, lo que le falta y lo que costaría entrar. */
export interface CircleAlternative {
  readonly circleId: string;
  readonly terms: CircleTerms;
  /**
   * Integrantes que le faltan para arrancar. Es lo que ordena la lista y lo que la pantalla
   * muestra: «le faltan 2» es la razón por la que entrar ahí llena una junta y abrir otra no.
   */
  readonly missingMembers: number;
  /** La cuota base de **esa** junta (pozo entre sus turnos), no la de la duración pedida. */
  readonly installment: Money;
}

/**
 * De la que menos le falta a la que más. Entre iguales gana la más antigua.
 *
 * El criterio del ticket es «cuántos integrantes les faltan, de menos a más». El desempate no se
 * escribe aquí porque ya está resuelto: `listJoinable` devuelve del más antiguo al más nuevo y
 * `Array.prototype.sort` es estable desde ES2019, así que dos juntas a las que les falta lo mismo
 * conservan ese orden. Importa que sea así y no al revés: a igualdad de huecos, la que lleva más
 * tiempo esperando es la que antes arranca.
 */
export function byMissingMembers(a: CircleAlternative, b: CircleAlternative): number {
  return a.missingMembers - b.missingMembers;
}
