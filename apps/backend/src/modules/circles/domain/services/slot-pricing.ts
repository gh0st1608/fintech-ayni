import { Money } from '../../../../shared/domain/value-objects/money';
import { type Period } from '../../../../shared/domain/value-objects/period';
import { AppError, ConflictError, DomainError } from '../../../../shared/errors/app-error';
import { type CircleTerms } from '../value-objects/circle-terms';
import { type SlotPricingRules } from '../value-objects/slot-pricing-rules';

/** Tipos de turno del Figma (Slot, 55:9377): primeros, intermedios y últimos slots. */
export const SLOT_TYPES = ['fastest_payout', 'lowest_fees', 'highest_return'] as const;
export type SlotType = (typeof SLOT_TYPES)[number];

export class SlotOutOfRangeError extends DomainError {
  constructor(months: number) {
    super('SLOT_OUT_OF_RANGE', `El slot debe estar entre 1 y ${months}`);
  }
}

/**
 * Una membresía sin el precio que se congeló al unirse (COPAYNI-131).
 *
 * Hasta la fase 4 esto se resolvía recotizando con las reglas vigentes, y por eso no era un error.
 * Con los parámetros versionados (COPAYNI-129) esa salida es la que hay que cerrar: recotizar
 * significaría cambiarle la cuota a alguien porque finanzas publicó una versión nueva, no porque
 * nadie lo decidiera para esa persona. Ya no hay un valor correcto que devolver, así que esto deja
 * de ser un caso y pasa a ser un defecto de datos.
 *
 * `infrastructure` y no `domain`: quien pide no ha hecho nada mal. El cliente recibe 503 con el
 * código, y el mensaje con el turno queda en el log, que es donde sirve.
 *
 * La reja de verdad es `NOT NULL` en la columna (COPAYNI-131); esto es lo que se ve si alguna vez
 * falla, por ejemplo al leer una base anterior a esa migración.
 */
export class MissingFrozenPriceError extends AppError {
  readonly kind = 'infrastructure';

  constructor(position: number) {
    super(
      'MISSING_FROZEN_PRICE',
      `El turno ${position} no tiene el precio que se congeló al unirse`,
    );
  }
}

/**
 * La vacante ya no se puede tomar: su mes de cobro venció o el círculo no la ofrece (COPAYNI-59).
 */
export class VacancyClosedError extends ConflictError {
  constructor() {
    super('VACANCY_CLOSED', 'El turno vacante ya no se puede tomar');
  }
}

export interface SlotQuote {
  /** 1 = cobra el primer mes. */
  position: number;
  payoutPeriod: Period;
  type: SlotType;
  /** Fee por cobrar antes (solo Fastest Payout). */
  fee: Money;
  /** Descuento por cobrar al final (solo Highest Return). */
  discount: Money;
  adminFee: Money;
  /** Una cuota por mes del círculo, en orden. */
  installments: Money[];
  totalPaid: Money;
  /** Lo que recibe el miembro en su mes de cobro, sin la retención. */
  netPayout: Money;
  /**
   * Parte del payout que se retiene para pagar las últimas cuotas de quien cobra
   * (COPAYNI-60, pending-scope §3.1). Cero en los demás.
   */
  retention: Money;
  /**
   * Puesta al día de quien toma una vacante (COPAYNI-59): la parte de cada cuota que paga los
   * meses ya transcurridos y va al fondo de garantía. Falta en un slot normal.
   */
  catchUp?: Money[];
}

/**
 * Precio del slot congelado al unirse (COPAYNI-55): lo que el miembro aceptó. Un cambio posterior
 * de `SlotPricingRules` no lo altera. El resto de `SlotQuote` se deriva de las condiciones.
 */
export type SlotPrice = Pick<
  SlotQuote,
  'type' | 'fee' | 'discount' | 'adminFee' | 'installments' | 'netPayout' | 'catchUp'
> &
  /** Falta en las membresías anteriores a COPAYNI-60: sin retención. */
  Partial<Pick<SlotQuote, 'retention'>>;

/**
 * La cotización de una membresía: la que aceptó, no la que saldría hoy.
 *
 * Es una **función y no un método** porque no depende de las reglas de precio: desde COPAYNI-131
 * una membresía sin precio congelado es un error, así que ya no hay nada que recotizar. Eso es lo
 * que permite que quien solo lee precios congelados —Mis juntas, el detalle, el pago de una cuota,
 * la pausa— deje de necesitar una instancia de `SlotPricing`, y con ella deje de depender de unas
 * reglas que podrían no ser las suyas (COPAYNI-133).
 *
 * `price` sigue admitiendo ausencia en el tipo porque `Membership.price` es opcional en el
 * dominio, y endurecerlo ahí tocaría 90 literales de prueba para proteger un caso que la columna
 * `NOT NULL` ya hace imposible.
 */
export function quoteOf(
  terms: CircleTerms,
  position: number,
  price: SlotPrice | undefined,
): SlotQuote {
  if (!price) throw new MissingFrozenPriceError(position);
  return {
    ...price,
    position,
    payoutPeriod: terms.payoutPeriodOf(position),
    totalPaid: price.installments.reduce((sum, installment) => sum.add(installment)),
    retention: price.retention ?? Money.zero(terms.currency),
  };
}

export const priceOf = ({
  type,
  fee,
  discount,
  adminFee,
  installments,
  netPayout,
  catchUp,
  retention,
}: SlotQuote): SlotPrice => ({
  type,
  fee,
  discount,
  adminFee,
  installments,
  netPayout,
  ...(catchUp && { catchUp }),
  ...(retention.isPositive() && { retention }),
});

/** Cuántas de las últimas cuotas paga la retención del slot. */
export const retainedInstallments = (
  quote: Pick<SlotQuote, 'retention'>,
  baseInstallment: Money,
): number => quote.retention.amount / baseInstallment.amount;

/** Total de la puesta al día de un slot; cero si no la tiene. */
export const catchUpTotal = (quote: Pick<SlotQuote, 'catchUp' | 'netPayout'>): Money =>
  (quote.catchUp ?? []).reduce(
    (sum, share) => sum.add(share),
    Money.zero(quote.netPayout.currency),
  );

/**
 * Precio de cada slot según `SlotPricingRules`. Reglas visibles en el Figma (55:9444):
 * los primeros slots pagan fee, los intermedios no, los últimos reciben descuento, y las
 * Admin Fees se reparten en partes iguales hasta el mes de payout.
 *
 * Supuestos provisionales, a validar con el PO (pending-scope R1 y R4):
 * - El fee del slot también se reparte en partes iguales hasta el mes de payout.
 * - El descuento se reparte en partes iguales entre todas las cuotas.
 * - Fee y descuento varían linealmente según la distancia al extremo de su grupo.
 */
export class SlotPricing {
  constructor(private readonly rules: SlotPricingRules) {}

  /**
   * Cuántos slots son Fastest Payout y cuántos Highest Return para `months` slots.
   *
   * Un grupo con proporción configurada mayor que cero recibe **al menos un slot** (COPAYNI-124).
   * El reparto proporcional a secas dejaba los dos grupos en cero con 2 o 3 slots, y entonces
   * todos los slots eran Lowest Fees, el único tipo que exige ingreso declarado: la junta quedaba
   * inconstruible para una cuenta nueva. Una proporción de cero sí se respeta, porque significa
   * que no se quiere ese tipo de slot.
   *
   * Cuando los dos grupos no caben, cede el rápido: es el que exige confianza previa, así que
   * conservar el de retorno es lo que mantiene la junta abierta a cuentas nuevas.
   */
  tiers(months: number): { fastest: number; highest: number } {
    const { fastestShareBps, highestShareBps } = this.rules.props;
    const share = (bps: number): number =>
      bps > 0 ? Math.max(1, Math.floor((months * bps) / 10_000)) : 0;

    const highest = Math.min(share(highestShareBps), months);
    return { fastest: Math.min(share(fastestShareBps), months - highest), highest };
  }

  typeOf(position: number, months: number): SlotType {
    const { fastest, highest } = this.tiers(months);
    if (position <= fastest) return 'fastest_payout';
    if (position > months - highest) return 'highest_return';
    return 'lowest_fees';
  }

  quote(terms: CircleTerms, position: number): SlotQuote {
    return this.price(terms, position, 0);
  }

  /**
   * Precio de la vacante `position` para quien la toma desde el mes `joinMonth` (0 = el primer mes
   * del círculo), COPAYNI-59 y pending-scope §3.1 (R17):
   * - No paga los meses anteriores a `joinMonth`: su cuota es cero.
   * - Paga la puesta al día (las cuotas base de esos meses), repartida en partes iguales entre sus
   *   cuotas hasta su mes de cobro, igual que el fee y las Admin Fees.
   * - El descuento se reparte entre sus cuotas restantes. Fee, descuento y payout son los del turno.
   * Solo se puede tomar antes de su mes de cobro o en ese mes: `joinMonth < position`.
   */
  replacementQuote(terms: CircleTerms, position: number, joinMonth: number): SlotQuote {
    if (!Number.isInteger(joinMonth) || joinMonth < 1 || joinMonth >= position) {
      throw new VacancyClosedError();
    }
    return this.price(terms, position, joinMonth);
  }

  private price(terms: CircleTerms, position: number, joinMonth: number): SlotQuote {
    const { months, payout, currency } = terms;
    if (!Number.isInteger(position) || position < 1 || position > months) {
      throw new SlotOutOfRangeError(months);
    }
    const {
      maxFeeBps,
      maxDiscountBps,
      adminFeeBps,
      adminFeeMode,
      retentionCoverageDays,
      retentionMaxPotBps,
    } = this.rules.props;
    const { fastest, highest } = this.tiers(months);
    const type = this.typeOf(position, months);

    const fee =
      type === 'fastest_payout'
        ? payout.percentage(maxFeeBps, fastest - position + 1, fastest)
        : Money.zero(currency);
    const discount =
      type === 'highest_return'
        ? payout.percentage(maxDiscountBps, position - (months - highest), highest)
        : Money.zero(currency);
    const adminFee = payout.percentage(adminFeeBps);

    const zero = Money.zero(currency);
    const upfront = adminFeeMode === 'added_to_installments' ? fee.add(adminFee) : fee;
    const upfrontShares = upfront.allocate(position - joinMonth);
    const catchUpShares = terms.baseInstallment.times(joinMonth).allocate(position - joinMonth);
    const discountShares = discount.allocate(months - joinMonth);
    const share = (shares: Money[], month: number, until: number) =>
      month >= joinMonth && month < until ? shares[month - joinMonth]! : zero;
    const catchUp = Array.from({ length: months }, (_, month) =>
      share(catchUpShares, month, position),
    );
    const installments = Array.from({ length: months }, (_, month) =>
      month < joinMonth
        ? zero
        : terms.baseInstallment
            .add(share(upfrontShares, month, position))
            .add(catchUp[month]!)
            .subtract(share(discountShares, month, months)),
    );

    // Retención (COPAYNI-60; proporcional desde P1/P5 de pending-scope §3.2): todos los turnos
    // retienen las cuotas que cubren `retentionCoverageDays`, acotadas por las que les quedan tras
    // cobrar. Cortarla en la primera mitad dejaba al turno 6 con más exposición que al 5, un
    // escalón aprovechable.
    //
    // La cobertura va en días y el número de cuotas se deriva de la cadencia (COPAYNI-112): 60
    // días son 2 cuotas mensuales —lo de siempre— y 9 semanales. Además se acota como parte del
    // pozo, para que una junta corta no retenga más de lo que negocio decida.
    const perTurnDays = terms.cadence.approximateTurnDays();
    const byCoverage = Math.ceil((retentionCoverageDays ?? 0) / perTurnDays);
    const byPot = Math.floor(
      payout.percentage(retentionMaxPotBps ?? 10_000).amount / terms.baseInstallment.amount,
    );
    const retained = Math.max(0, Math.min(byCoverage, byPot, months - position));
    const retention = terms.baseInstallment.times(retained);
    const fullPayout = adminFeeMode === 'deducted_from_payout' ? payout.subtract(adminFee) : payout;

    return {
      position,
      payoutPeriod: terms.payoutPeriodOf(position),
      type,
      fee,
      discount,
      adminFee,
      installments,
      totalPaid: installments.reduce((sum, installment) => sum.add(installment)),
      netPayout: fullPayout.subtract(retention),
      retention,
      ...(joinMonth > 0 && { catchUp }),
    };
  }

  /** @deprecated Usa la función `quoteOf`: leer un precio congelado no depende de las reglas. */
  quoteOf(terms: CircleTerms, position: number, price: SlotPrice | undefined): SlotQuote {
    return quoteOf(terms, position, price);
  }

  quoteAll(terms: CircleTerms): SlotQuote[] {
    return Array.from({ length: terms.months }, (_, index) => this.quote(terms, index + 1));
  }
}
