import { type EntityManager } from 'typeorm';

import { type OriginatedCirclesCriteria } from '../../../application/ports/circle-repository.port';
import { DISCOVERABLE_VISIBILITIES } from '../../../domain/value-objects/circle-visibility';

/** Un llenado completo: el umbral en puntos básicos cuando nadie lo configuró. */
const FULL_BPS = 10_000;

/**
 * La clave del cerrojo por cesta (COPAYNI-156).
 *
 * Lleva las cuatro condiciones que definen la cesta y **no** el usuario: lo que se serializa es
 * abrir una junta de esas condiciones, no lo que hace una persona. Dos peticiones de personas
 * distintas en la misma cesta tienen que esperarse; las de cestas distintas, no.
 */
export const basketLockKey = (criteria: OriginatedCirclesCriteria): string =>
  [
    'basket',
    criteria.payout.amount,
    criteria.payout.currency,
    criteria.months,
    criteria.cadence.id,
  ].join(':');

/**
 * Cuántas juntas de esa cesta originó el usuario y **siguen bloqueándola** (COPAYNI-156).
 *
 * Recibe el `EntityManager` en lugar de usar el del repositorio para poder contar dentro de la
 * transacción que inserta la junta, bajo el cerrojo de la cesta: contar fuera y escribir después
 * deja pasar dos peticiones simultáneas.
 *
 * Las mismas dos condiciones de «abierta» que `joinable()` —no arrancó y no está llena—, más el
 * umbral de desbordamiento: una junta que ya alcanzó `overflowFillBps` de sus turnos no cuenta,
 * porque va a arrancar de todos modos y abrir la siguiente ya no le quita demanda. La comparación
 * va multiplicada para no dividir en SQL: `tomados * 10000 < turnos * umbral`. Con el umbral en
 * 10000 queda `tomados < turnos`, que es la condición de «no llena» de siempre.
 *
 * `originated_by::text` por lo mismo que en `joinable()`: la columna es `uuid` y los
 * identificadores de las pruebas no lo son.
 *
 * Las **privadas no consumen el tope** (COPAYNI-160), con la misma lista blanca que `joinable()`:
 * las dos preguntas son «¿llega esta junta a desconocidos?», así que una visibilidad nueva las
 * contesta a la vez o ninguna.
 */
export async function countOpenOriginated(
  manager: EntityManager,
  criteria: OriginatedCirclesCriteria,
): Promise<number> {
  const { payout, months, cadence, startsAfter, userId, overflowFillBps } = criteria;
  const [row] = await manager.query<{ count: string }[]>(
    `SELECT count(*)::text AS count
       FROM circles c
      WHERE c.originated_by::text = $1
        AND c.payout_amount = $2 AND c.currency = $3
        AND c.turns = $4 AND c.cadence = $5
        AND c.starts_on > $6::date
        AND c.visibility = ANY($7::text[])
        AND (SELECT count(*) FROM circle_memberships m WHERE m.circle_id = c.id) * 10000
            < c.turns * $8::int`,
    [
      userId,
      payout.amount,
      payout.currency,
      months,
      cadence.id,
      startsAfter.toString(),
      [...DISCOVERABLE_VISIBILITIES],
      overflowFillBps ?? FULL_BPS,
    ],
  );
  return Number(row?.count ?? 0);
}
