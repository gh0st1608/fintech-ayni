import { DomainError } from '../../../../shared/errors/app-error';

/**
 * La persona ya tiene abiertas tantas juntas de esa cesta como el tope permite (COPAYNI-156).
 *
 * Es `DomainError` —422— como `OriginateNotAllowedError`: la petición está bien formada y la
 * persona está autenticada; lo que no se cumple es una regla de negocio, y además es temporal, que
 * es justo lo que un 403 no diría. Deja de incumplirse en cuanto la junta que ya abrió arranque.
 *
 * Los detalles dicen el tope y cuántas tiene, para que la app pueda escribir «ya tienes 1 junta
 * abierta de 3.000 en 12 meses» sin volver a preguntar ni recalcular la regla.
 */
export class OpenCircleLimitError extends DomainError {
  constructor(limit: number, current: number) {
    super('OPEN_CIRCLE_LIMIT_REACHED', 'Ya abriste una junta con esas condiciones', {
      limit: String(limit),
      current: String(current),
    });
  }
}

/**
 * Cuántas juntas puede tener una persona **abiertas a la vez en la misma cesta** (COPAYNI-156).
 *
 * El problema que acota: nada impedía abrir cinco juntas de 3.000 en 12 meses y quedarse esperando
 * a que se llenaran las cinco. El emparejamiento dirige a la junta que ya existe (COPAYNI-155), así
 * que quien llega a crear una segunda de la misma cesta es, casi siempre, alguien que ya tiene un
 * puesto en la primera y a quien por eso no se le puede ofrecer.
 *
 * **No resuelve la densidad**, y conviene no esperar que lo haga: limitar no junta gente. Con 81
 * cestas, lo que produce juntas que arrancan es concentrar —dirigir a la más cercana (COPAYNI-155)
 * y hacer que nazcan completas (COPAYNI-157)—. Esto solo evita que una persona fragmente su propia
 * cesta mientras eso ocurre.
 *
 * **Solo cuenta las abiertas.** Una junta que arrancó ya no compite por miembros, y una llena
 * tampoco: el tope mide cuántas juntas de esa cesta están esperando a llenarse por su causa, no
 * cuántas abrió en su vida.
 *
 * `limit` en **cero es sin tope**, que es el comportamiento anterior a este ticket.
 */
export function assertBasketRoom(open: number, limit: number): void {
  if (limit > 0 && open >= limit) throw new OpenCircleLimitError(limit, open);
}
