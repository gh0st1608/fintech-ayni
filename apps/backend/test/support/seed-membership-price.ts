import { type INestApplication } from '@nestjs/common';

import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '@src/modules/parameters/application/slot-pricing-resolver';
import { priceOf, SlotPricing } from '@src/modules/circles/domain/services/slot-pricing';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { toStoredPrice } from '@src/modules/circles/infrastructure/persistence/typeorm/slot-price.mapper';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';

/** Cualquier día 1: el precio no depende del arranque, pero `CircleTerms` exige una fecha. */
const ANY_START = LocalDate.parse('2026-01-01');

/**
 * El precio congelado de una membresía sembrada a mano (COPAYNI-131).
 *
 * Las siembras de e2e insertaban `circle_memberships` sin precio, y la aplicación las recotizaba
 * con las reglas vigentes. Esa vía ya no existe: la columna es `NOT NULL` y leer una membresía sin
 * precio es un error. Así que la siembra tiene que escribir lo que escribiría una unión real.
 *
 * Lo cotiza **las reglas que usa la propia aplicación**, resueltas por su mismo puerto, y no una
 * copia: así el valor sembrado es idéntico al que escribiría una unión real, y las esperanzas de
 * las pruebas que ya existían siguen valiendo sin tocarlas. Si se copiaran los bps aquí,
 * cualquier cambio de los parámetros de precio rompería estas pruebas por el motivo equivocado.
 *
 * El pozo, los turnos y la moneda tienen que ser los que se insertan en `circles`: `Circle.restore`
 * valida que el precio corresponda al número de turnos y a la moneda, y si no, rechaza el círculo
 * entero. El arranque no hace falta, porque no entra en el cálculo; la cadencia sí, que decide
 * cuántas cuotas se retienen.
 *
 * `source` es la aplicación cuando hay una —las pruebas e2e— y una `SlotPricing` suelta cuando no,
 * como en las de integración que trabajan a puro SQL. Con la aplicación el precio sale del
 * resolutor, que es el que responde las peticiones; con `TEST_PRICING` sale de los valores por
 * defecto, que basta cuando la prueba no mira importes. Es asíncrona porque resolver las reglas
 * vigentes es una lectura (COPAYNI-133): ya no hay una instancia fija en el contenedor.
 */
export async function seededPrice(
  source: INestApplication | SlotPricing,
  circle: {
    /** Pozo en unidades menores, como en la columna `payout_amount`. */
    payout: number;
    turns: number;
    /** Turno que ocupa la membresía: 1 cobra primero. */
    position: number;
    currency?: string;
    cadence?: string;
  },
): Promise<string> {
  const terms = CircleTerms.create({
    payout: Money.of(circle.payout, circle.currency ?? 'PEN'),
    turns: circle.turns,
    cadence: circle.cadence ? Cadence.parse(circle.cadence) : Cadence.default,
    startsOn: ANY_START,
  });
  const pricing =
    source instanceof SlotPricing
      ? source
      : await source.get<SlotPricingResolverPort>(SLOT_PRICING_RESOLVER).current();
  return JSON.stringify(toStoredPrice(priceOf(pricing.quote(terms, circle.position))));
}
