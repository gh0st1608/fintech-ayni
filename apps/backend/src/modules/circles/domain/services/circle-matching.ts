import { Money } from '../../../../shared/domain/value-objects/money';

/**
 * Hasta dónde se puede estirar el pozo para emparejar a alguien con una junta que ya existe
 * (COPAYNI-155).
 *
 * El problema que resuelve es de densidad, no de precio. El emparejamiento exige pozo, turnos,
 * cadencia y moneda **exactos**, así que cada combinación es una cola que no se ayuda con las
 * demás: con el catálogo de dev son 27 pares de monto y duración por 3 cadencias, **81 cestas**,
 * y con cien usuarios eso da algo más de una persona por cesta cuando una junta necesita de 4 a
 * 12. El síntoma no es un error: es «mi junta nunca se llena». Concentrar la demanda en la junta
 * existente más cercana es lo que produce juntas que arrancan; limitar no junta gente.
 *
 * **Se estira el pozo y nada más.** La cadencia queda fuera por la razón que fijó COPAYNI-114:
 * quien pidió una junta mensual no puede acabar en una semanal pagando cuatro veces más a
 * menudo de lo que aceptó. Los turnos quedan fuera porque son la duración que el usuario eligió
 * y el número de cuotas que va a pagar. El pozo es además la dimensión donde el catálogo se
 * fragmenta más —siete montos frente a cinco duraciones—, así que es la que más cestas une.
 *
 * El margen es un parámetro y nace en **cero**, que reproduce exactamente el comportamiento
 * anterior: sin margen, la única junta «cercana» es la que coincide al céntimo.
 */
export interface PayoutWindow {
  readonly min: Money;
  readonly max: Money;
}

/** Margen inválido: negativo, no entero, o mayor que el pozo entero. */
export class InvalidPayoutToleranceError extends Error {
  constructor(toleranceBps: number) {
    super(`El margen de emparejamiento no es válido: ${toleranceBps}`);
  }
}

/**
 * La franja de pozos que se aceptan para `payout` con ese margen, en puntos básicos.
 *
 * Simétrica a propósito. Hacia abajo el usuario recibe menos de lo que pidió; hacia arriba paga
 * una cuota mayor que la que tenía en mente, y es la dirección que inquieta. No se recorta aquí
 * porque la oferta **dice** a qué junta dirige —`match` y el pozo real viajan en la respuesta— y
 * el usuario confirma sobre esos términos, no sobre los que pidió. Recortarla a una sola
 * dirección reduciría a la mitad las cestas que se unen sin ganar ninguna garantía que la
 * pantalla no dé ya.
 */
export function payoutWindow(payout: Money, toleranceBps: number): PayoutWindow {
  if (!Number.isSafeInteger(toleranceBps) || toleranceBps < 0) {
    throw new InvalidPayoutToleranceError(toleranceBps);
  }
  const margin = payout.percentage(toleranceBps);
  return {
    min: Money.of(payout.amount - margin.amount, payout.currency),
    max: Money.of(payout.amount + margin.amount, payout.currency),
  };
}

/** Si ese pozo entra en la franja de lo pedido. La moneda tiene que ser la misma. */
export function withinWindow(candidate: Money, window: PayoutWindow): boolean {
  return (
    candidate.currency === window.min.currency &&
    candidate.amount >= window.min.amount &&
    candidate.amount <= window.max.amount
  );
}

/**
 * Qué relación tiene la junta ofrecida con lo que se pidió (COPAYNI-155).
 *
 * Viaja en la respuesta de la oferta porque sin ella el cliente no puede distinguir «esta es tu
 * junta» de «no había ninguna con tu monto, mira esta otra», y acabaría dibujando la segunda
 * como si fuera la primera. `new` es el caso en el que no se dirigió a ninguna: la junta todavía
 * no existe y nace al unirse el primer miembro.
 */
export const CIRCLE_MATCHES = ['exact', 'nearby', 'new'] as const;

export type CircleMatch = (typeof CIRCLE_MATCHES)[number];

/** `exact` si coincide al céntimo con lo pedido, `nearby` si se estiró el pozo. */
export function matchOf(requested: Money, offered: Money): CircleMatch {
  return offered.equals(requested) ? 'exact' : 'nearby';
}
