import { type CurrencySettings } from '../../../../shared/application/ports/currencies.port';
import { type Money } from '../../../../shared/domain/value-objects/money';
import {
  type MonthlyPayIn,
  payInByMonth,
  totalPayInByMonth,
} from '../../domain/services/monthly-pay-in';
import { TurnSchedule } from '../../domain/services/turn-schedule';
import { quoteOf } from '../../domain/services/slot-pricing';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { type CircleRepositoryPort, type MemberCircle } from '../ports/circle-repository.port';

/**
 * El cronograma de cobro de una junta, que es quien sabe en qué mes vence cada turno. Recibe el
 * día de cobro en lugar de pedirlo: lo resuelve una sola vez quien lo llama (COPAYNI-133).
 */
export function collectionSchedule(terms: CircleTerms, dueDay: number): TurnSchedule {
  return TurnSchedule.forCollection({
    startsOn: terms.startsOn,
    cadence: terms.cadence,
    turns: terms.turns,
    dueDay,
  });
}

/** Las membresías activas de la persona, todas: el límite no se evalúa a medias. */
export async function openMembershipsOf(
  userId: string,
  circles: CircleRepositoryPort,
): Promise<MemberCircle[]> {
  const found: MemberCircle[] = [];
  let cursor: string | null = null;
  do {
    const page = await circles.listMemberships({ userId, status: 'active', limit: 50, cursor });
    found.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return found;
}

/**
 * Lo que la persona pagaría cada mes calendario si asume estas cuotas: las del puesto que está
 * tomando más las de los círculos en los que ya participa (COPAYNI-110). El límite de pay-in es de
 * la persona y es mensual, así que no se puede evaluar mirando solo un círculo ni solo una cuota.
 *
 * Todo se lleva a la moneda del círculo al que se quiere unir, que es la del límite ya convertido.
 * Lo que ya paga se convierte **hacia arriba** (pending-scope M2): ante un redondeo, se prefiere
 * sobrestimar el compromiso antes que autorizar de más.
 *
 * Recibe los términos y las cuotas en lugar de un `Circle` porque también lo usa la cola
 * (COPAYNI-157), donde la junta todavía no existe: lo que se evalúa es el compromiso, y el
 * compromiso lo definen el cronograma y las cuotas, no la existencia de la fila.
 */
export async function monthlyPayInOf(params: {
  userId: string;
  /** Condiciones de la junta a la que se uniría; en la cola, las que tendría al nacer. */
  terms: CircleTerms;
  /** Las cuotas cotizadas del puesto que toma, en orden. */
  installments: readonly Money[];
  /** Moneda en la que se evalúa el límite: la de esa junta. */
  currency: string;
  dueDay: number;
  circles: CircleRepositoryPort;
  currencies: CurrencySettings;
}): Promise<MonthlyPayIn[]> {
  const { userId, terms, installments, currency, dueDay, circles, currencies } = params;
  return totalPayInByMonth([
    payInByMonth([...installments], collectionSchedule(terms, dueDay)),
    await committedPayInOf({ userId, currency, dueDay, circles, currencies }),
  ]);
}

/**
 * Lo que la persona **ya** paga cada mes por las juntas en las que participa, en `currency`.
 *
 * Es la mitad de `monthlyPayInOf` que no depende del puesto que se esté evaluando, y por eso sale
 * aparte: ofrecer alternativas (COPAYNI-155) compara varias duraciones contra el mismo límite, y
 * volver a leer las membresías y a convertirlas una vez por alternativa sería pedir la misma
 * respuesta N veces. Separado, se resuelve una vez y se suma a cada candidata.
 *
 * Se convierte **hacia arriba** (pending-scope M2): ante un redondeo, se prefiere sobrestimar el
 * compromiso antes que autorizar de más.
 */
export async function committedPayInOf(params: {
  userId: string;
  currency: string;
  dueDay: number;
  circles: CircleRepositoryPort;
  currencies: CurrencySettings;
}): Promise<MonthlyPayIn[]> {
  const { userId, currency, dueDay, circles, currencies } = params;
  const { rates } = currencies;
  const parts: MonthlyPayIn[][] = [];
  for (const member of await openMembershipsOf(userId, circles)) {
    // El círculo al que se une puede ser uno en el que ya está (tomar otra vacante no es el
    // caso: una persona ocupa un solo turno), así que no hay nada que descontar.
    const { terms: memberTerms, position, price } = member;
    const quote = quoteOf(memberTerms, position, price);
    const converted = quote.installments.map((amount) => rates.convert(amount, currency, 'up'));
    parts.push(payInByMonth(converted, collectionSchedule(memberTerms, dueDay)));
  }
  return totalPayInByMonth(parts);
}
