import { type ClockPort } from '@src/shared/application/ports/clock.port';
import { type CurrenciesResolverPort } from '@src/modules/parameters/application/currencies-resolver';
import { type CurrencySettings } from '@src/shared/application/ports/currencies.port';
import {
  CurrencyNotSupportedError,
  type JoinConfigRepositoryPort,
} from '@src/modules/circles/application/ports/join-config-repository.port';
import { type CircleRepositoryPort } from '@src/modules/circles/application/ports/circle-repository.port';
import { type MemberDebtsPort } from '@src/modules/circles/application/ports/member-debts.port';
import { type MembershipAgreementsPort } from '@src/modules/circles/application/ports/membership-agreements.port';
import { type MemberHistoryPort } from '@src/modules/circles/application/ports/member-history.port';
import { type CircleAssignmentSettings } from '@src/modules/circles/application/use-cases/get-available-slots.use-case';
import { type SlotPricingResolverPort } from '@src/modules/parameters/application/slot-pricing-resolver';
import { type AgreementSettingsResolverPort } from '@src/modules/parameters/application/agreement-settings-resolver';
import {
  type CircleTermsResolverPort,
  type CycleSettingsResolverPort,
} from '@src/modules/parameters/application/cycle-settings-resolver';
import { type CircleCycleSettings } from '@src/modules/circles/application/use-cases/cycle-settings';
import { JoinCircleUseCase } from '@src/modules/circles/application/use-cases/join-circle.use-case';
import { JoinCircleQueueUseCase } from '@src/modules/circles/application/use-cases/circle-queue.use-cases';
import { type CircleQueueRepositoryPort } from '@src/modules/circles/application/ports/circle-queue-repository.port';
import { type TrustSettings } from '@src/modules/circles/application/use-cases/trust';
import { type DelinquencyPolicy } from '@src/modules/circles/domain/entities/circle-cycle';
import { JoinConfig } from '@src/modules/circles/domain/entities/join-config';
import { type JoinApplicant } from '@src/modules/circles/domain/services/join-eligibility';
import {
  priceOf,
  type SlotPrice,
  SlotPricing,
} from '@src/modules/circles/domain/services/slot-pricing';
import { type CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { PayoutRange } from '@src/modules/circles/domain/value-objects/payout-range';
import { SlotPricingRules } from '@src/modules/circles/domain/value-objects/slot-pricing-rules';
import {
  type CircleAssignmentResolverPort,
  type RecommendationsResolverPort,
  type TrustSettingsResolverPort,
} from '@src/modules/parameters/application/circle-offer-resolvers';
import {
  type GuaranteeFundSettingsResolverPort,
  type StaffApprovalSettingsResolverPort,
} from '@src/modules/parameters/application/approval-settings-resolvers';
import { Money } from '@src/shared/domain/value-objects/money';
import { currencySettingsFrom } from '@src/shared/application/currency-settings';

import { TestClock } from './create-test-app';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { type OriginatorSettings } from '@src/modules/circles/domain/services/originator-policy';
import { type InstallmentRecord } from '@src/modules/circles/domain/services/payment-streak';
import { type OriginatorSettingsResolverPort } from '@src/modules/parameters/application/circle-offer-resolvers';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Period } from '@src/shared/domain/value-objects/period';

const pen = (major: number) => Money.of(major * 100, 'PEN');

/** Los valores por defecto de la configuración (iguales al adaptador falso de mobile). */
export const TEST_PRICING_RULES = SlotPricingRules.create({
  fastestShareBps: 2_500,
  highestShareBps: 2_500,
  maxFeeBps: 1_000,
  maxDiscountBps: 500,
  adminFeeBps: 1_200,
  adminFeeMode: 'added_to_installments',
});

export const TEST_PRICING = new SlotPricing(TEST_PRICING_RULES);

/**
 * El puerto que resuelve las reglas de precio **vigentes** (COPAYNI-133, paso 3).
 *
 * Los casos de uso que cotizan algo nuevo ya no reciben una `SlotPricing` fija: reciben el puerto
 * que la resuelve, para que una versión publicada se note sin desplegar. En una prueba eso es una
 * constante: lo que se quiere fijar aquí es el comportamiento del caso de uso con unas reglas
 * dadas, no la resolución, que tiene las suyas en `modules/parameters`.
 */
export const pricingResolver = (pricing: SlotPricing = TEST_PRICING): SlotPricingResolverPort => ({
  current: () => Promise.resolve(pricing),
});

/**
 * El precio que una membresía congeló al unirse (COPAYNI-55), para las pruebas que siembran
 * membresías a mano en vez de pasar por el caso de uso.
 *
 * Hace falta desde COPAYNI-131: una membresía sin precio congelado ya no se recotiza con las
 * reglas vigentes, falla. Por defecto cotiza con `TEST_PRICING`, que es lo que devolvía la
 * recotización, de modo que las esperanzas que comparan con `TEST_PRICING.quote` siguen valiendo.
 * Pásale otra instancia para representar a quien se unió antes de un cambio de parámetros.
 */
export const frozenPrice = (
  terms: CircleTerms,
  position: number,
  pricing: SlotPricing = TEST_PRICING,
): SlotPrice => priceOf(pricing.quote(terms, position));

/** Los valores por defecto de la configuración: 3 días de gracia, mora de 3 % y penalidad de 5 %. */
export const TEST_DELINQUENCY: DelinquencyPolicy = {
  graceDays: 3,
  lateFeeBps: 300,
  refundPenaltyBps: 500,
};

/** Día de vencimiento de las cuotas en las pruebas de unión a una vacante (COPAYNI-59). */
export const TEST_DUE_DAY = 5;
/** Versión vigente de los términos del círculo en las pruebas (COPAYNI-86). */
export const TEST_TERMS_VERSION = '2026-11';

/** 25 % de las Admin Fees al fondo de garantía, el valor por defecto (R18). */
export const TEST_FUND_SHARE_BPS = 2_500;

/** La configuración del motor de ciclo por defecto de las pruebas. */
export const TEST_CYCLE_SETTINGS: CircleCycleSettings = {
  dueDay: TEST_DUE_DAY,
  timeZone: 'America/Lima',
  delinquency: TEST_DELINQUENCY,
  delinquencyByCadence: {},
  fundFeeShareBps: TEST_FUND_SHARE_BPS,
  startApprovalDays: 7,
};

/**
 * Los puertos que resuelven el grupo B del catálogo (COPAYNI-133, paso 3).
 *
 * Igual que `pricingResolver`: en una prueba el valor vigente es una constante, porque lo que se
 * fija es el comportamiento del caso de uso con unos valores dados y no la resolución. Acepta un
 * parcial para que cada prueba nombre solo lo que le importa.
 */
export const cycleSettingsResolver = (
  settings: Partial<CircleCycleSettings> = {},
): CycleSettingsResolverPort => {
  const current = { ...TEST_CYCLE_SETTINGS, ...settings };
  return { current: () => Promise.resolve(current) };
};

export const circleTermsResolver = (
  version: string = TEST_TERMS_VERSION,
): CircleTermsResolverPort => ({ current: () => Promise.resolve({ version }) });

export const agreementSettingsResolver = (
  signatureTtlHours = 72,
): AgreementSettingsResolverPort => ({
  current: () => Promise.resolve({ signatureTtlHours }),
});

/**
 * Escenarios de capital semilla para las pruebas (el monto real lo decide el PO, R18). Siguen la
 * regla propuesta: el saldo mínimo de los círculos previstos para los 3 primeros meses, con el
 * círculo de referencia de §3.1 (30.000 PEN en 10 meses, cuota base de 3.000) y 2 cuotas base por
 * círculo: 6.000 PEN por círculo. Es lo que adelanta el fondo, como máximo, por una expulsión
 * sin reemplazo antes de recuperar el pozo del turno vacante.
 */
export const SEED_CAPITAL_SCENARIOS = [
  { name: 'conservador', circles: 5, seed: pen(30_000) },
  { name: 'base', circles: 10, seed: pen(60_000) },
  { name: 'expansión', circles: 20, seed: pen(120_000) },
] as const;

/**
 * El valor por defecto de la regla de confianza: Fastest Payout pide 1 círculo completado.
 *
 * Los dos perfiles de COPAYNI-168 son **iguales** aquí a propósito, salvo lo que cada prueba
 * cambie: así una prueba que no habla de visibilidad sigue midiendo lo que medía, y la que sí
 * habla de ella tiene que declarar la diferencia en lugar de heredarla del fixture.
 */
export const TEST_TRUST: TrustSettings = {
  fastestMinCompletedCircles: { public: 1, private: 1 },
  lowestFeesRequiresIncome: { public: true, private: true },
};

/**
 * Los puertos que resuelven la **oferta vigente** (COPAYNI-133, paso 3).
 *
 * Son dobles con `current()` y no el servicio real, al contrario que `testParameters`: estos
 * paquetes son de tres campos o menos y la mayoría de las pruebas quiere fijar justamente el
 * número que mira. Cuando lo que importa es que el valor venga del catálogo con su tipo
 * comprobado, el sitio correcto es `testParameters`.
 */
export const trustResolver = (trust: TrustSettings = TEST_TRUST): TrustSettingsResolverPort => ({
  current: () => Promise.resolve(trust),
});

/** Las monedas vigentes (COPAYNI-167); por defecto solo PEN, con el cambio de USD cargado. */
export const currenciesResolver = (
  currencies: CurrencySettings = TEST_CURRENCIES,
): CurrenciesResolverPort => ({
  current: () => Promise.resolve(currencies),
});

/**
 * La configuración de asignación por defecto de las pruebas: mensual, un mes de desfase, Lima.
 *
 * El margen de emparejamiento va en cero, igual que en producción (COPAYNI-155): así cada prueba
 * que no habla del margen sigue viendo el emparejamiento exacto, y las que sí hablan de él lo
 * encienden a propósito.
 */
export const TEST_ASSIGNMENT: CircleAssignmentSettings = {
  strategy: 'fill_oldest',
  cadences: [Cadence.monthly],
  startOffsetMonths: 1,
  // Y la ventana de captación apagada, como en producción (COPAYNI-149): así las fechas de
  // arranque que las pruebas afirman siguen siendo las de siempre, y la que habla de la ventana
  // la enciende a propósito.
  minJoinWindowDays: 0,
  matchPayoutToleranceBps: 0,
  /*
   * Y el umbral de desbordamiento en el 80 % de producción (COPAYNI-156). Va el valor real y no
   * uno inerte porque este paquete es la referencia del guardián de regresión: con 10000 las
   * pruebas correrían contra una configuración que nadie despliega, y el día que el umbral
   * desplazara el emparejamiento no se vería aquí.
   */
  overflowFillBps: 8_000,
  // Y el modo de siempre (COPAYNI-157): las pruebas que no hablan de la cola ven la junta que
  // nace con una persona, que es lo que hace el producto desplegado.
  originationMode: 'immediate',
  // Y el tope por cesta en su valor de producción (COPAYNI-156): una junta abierta por persona y
  // cesta. Se deja el real y no «sin tope» porque es la regla con la que corre el producto, y una
  // prueba que necesite abrir dos juntas iguales tiene que decirlo.
  maxOpenOriginatedPerBasket: 1,
  timeZone: 'America/Lima',
};

export const assignmentResolver = (
  settings: Partial<CircleAssignmentSettings> = {},
): CircleAssignmentResolverPort => {
  const current = { ...TEST_ASSIGNMENT, ...settings };
  return { current: () => Promise.resolve(current) };
};

export const recommendationsResolver = (limit: number): RecommendationsResolverPort => ({
  current: () => Promise.resolve({ limit }),
});

export const fundSettingsResolver = (
  minInstallmentsPerCircle: number,
): GuaranteeFundSettingsResolverPort => ({
  current: () => Promise.resolve({ minInstallmentsPerCircle }),
});

export const staffApprovalResolver = (ttlHours: number): StaffApprovalSettingsResolverPort => ({
  current: () => Promise.resolve({ ttlHours }),
});

/**
 * Historial de un usuario: `completed` círculos terminados sin expulsión y las cuotas que se le
 * pasen, que son las que deciden si puede originar (COPAYNI-153).
 *
 * `expulsions` es cero salvo que se pida: a quien la plataforma ya echó de una junta no se le deja
 * abrir ninguna de las dos (COPAYNI-163), y la mayoría de las pruebas hablan de otra cosa.
 */
export const historyWith = (
  completed: number,
  installments: readonly InstallmentRecord[] = [],
  expulsions = 0,
): MemberHistoryPort => ({
  completedCirclesOf: () => Promise.resolve(completed),
  expulsionsOf: () => Promise.resolve(expulsions),
  installmentsOf: () => Promise.resolve([...installments]),
});

/**
 * `count` cuotas mensuales seguidas pagadas el día de su vencimiento, la última el mes anterior a
 * `before`. Es el historial que habilita a originar, construido hacia atrás para no depender de
 * cuántas cuotas pida el umbral.
 */
export const paidInstallmentsBefore = (
  count: number,
  before = Period.of(2026, 10),
): InstallmentRecord[] =>
  Array.from({ length: count }, (_, index) => {
    const period = before.addMonths(-(index + 1));
    const dueOn = LocalDate.parse(`${period.toString()}-05`);
    return { period, dueOn, status: 'paid', paidOn: dueOn, cadence: 'monthly' as const };
  });

export const originatorResolver = (
  settings: Partial<OriginatorSettings> = {},
): OriginatorSettingsResolverPort => ({
  current: () =>
    Promise.resolve({
      minPaidInstallments: 6,
      // Lo decidido por el PO: la junta terminada solo la pide la pública, y ninguna de las dos
      // tolera una expulsión (COPAYNI-163).
      minCompletedCircles: { public: 1, private: 0 },
      maxExpulsions: 0,
      ...settings,
    }),
});

/** Sin deudas por impago: nadie está bloqueado. */
export const NO_DEBTS: MemberDebtsPort = {
  openDebtsOf: () => Promise.resolve([]),
  settle: () => Promise.resolve(null),
};

/** PEN oficial y única habilitada por defecto; el tipo de cambio de USD sirve a las conversiones. */
export const TEST_CURRENCIES = currencySettingsFrom({
  DEFAULT_CURRENCY: 'PEN',
  SUPPORTED_CURRENCIES: [],
  EXCHANGE_RATES: ['USD:3.75'],
});

export const TEST_JOIN_CONFIG = JoinConfig.create({
  payoutRange: PayoutRange.create({ min: pen(3_000), max: pen(120_000), step: pen(500) }),
  savingProgramMax: pen(1_000_000),
  userPayoutLimit: null,
  durationOptions: [6, 10, 12],
});

/** La configuración de prueba en cada moneda habilitada, como `ConfigJoinConfigRepository`. */
export const joinConfigsFor = (currencies: CurrencySettings): JoinConfigRepositoryPort => ({
  getForUser: (_userId, currency = currencies.official) =>
    currencies.supported.includes(currency)
      ? Promise.resolve(TEST_JOIN_CONFIG.convertedTo(currency, currencies.rates))
      : Promise.reject(new CurrencyNotSupportedError()),
});

/** PEN y USD habilitadas, con USD a 3,75. */
export const TEST_CURRENCIES_WITH_USD = currencySettingsFrom({
  DEFAULT_CURRENCY: 'PEN',
  SUPPORTED_CURRENCIES: ['PEN', 'USD'],
  EXCHANGE_RATES: ['USD:3.75'],
});

/** Usuario con National ID, sin límite mensual y con método de cobro elegido. */
export const ELIGIBLE: JoinApplicant = {
  identityVerified: true,
  monthlyPayInLimit: null,
  incomeDeclared: true,
  payoutMethod: { type: 'bank_account', limit: null },
};

/** 15 de octubre de 2026 en Lima: los círculos que empiezan en noviembre todavía admiten miembros. */
export const JOIN_NOW = new Date('2026-10-15T15:00:00Z');

export function createJoinCircleUseCase(
  circles: CircleRepositoryPort,
  options: {
    applicant?: JoinApplicant;
    now?: Date;
    assignment?: Partial<CircleAssignmentSettings>;
    pricing?: SlotPricing;
    debts?: MemberDebtsPort;
    /** Círculos completados sin expulsión; por defecto 1, así puede tomar cualquier turno. */
    completedCircles?: number;
    /**
     * Cuotas del historial, que deciden si puede originar (COPAYNI-153). Por defecto, las seis
     * que habilitan: igual que `completedCircles`, el doble parte de alguien que **puede**, para
     * que cada prueba hable solo de lo que quiere comprobar.
     */
    installments?: readonly InstallmentRecord[];
    /** Veces que lo expulsaron (COPAYNI-163); por defecto ninguna, como el resto del doble. */
    expulsions?: number;
    /** Umbrales para originar; por defecto los decididos: 6 cuotas y 1 junta terminada. */
    originator?: Partial<OriginatorSettings>;
    /** Regla de confianza por tipo de turno; por defecto `TEST_TRUST`, igual en las dos visibilidades. */
    trust?: TrustSettings;
    currencies?: CurrencySettings;
    agreements?: MembershipAgreementsPort;
  } = {},
): JoinCircleUseCase {
  const applicant = options.applicant ?? ELIGIBLE;
  return new JoinCircleUseCase(
    joinConfigsFor(options.currencies ?? TEST_CURRENCIES),
    circles,
    pricingResolver(options.pricing ?? TEST_PRICING),
    assignmentResolver(options.assignment),
    { applicantFor: () => Promise.resolve(applicant) },
    options.debts ?? NO_DEBTS,
    // La unión necesita la morosidad para el documento que se firma (COPAYNI-119).
    cycleSettingsResolver(),
    historyWith(
      options.completedCircles ?? 1,
      options.installments ?? paidInstallmentsBefore(6),
      options.expulsions ?? 0,
    ),
    trustResolver(options.trust),
    originatorResolver(options.originator),
    currenciesResolver(options.currencies),
    new TestClock(options.now ?? JOIN_NOW),
    circleTermsResolver(),
    options.agreements ?? NO_AGREEMENTS,
  );
}

/**
 * El caso de uso de la cola (COPAYNI-157), con el modo encendido por defecto.
 *
 * Lo enciende el doble y no cada prueba porque una cola apagada no hace nada: el modo `immediate`
 * es lo que comprueba la prueba que se ocupa de que esté apagado, y pasa `assignment` a mano.
 */
export function createCircleQueueUseCase(
  circles: CircleRepositoryPort,
  queues: CircleQueueRepositoryPort,
  options: {
    applicant?: JoinApplicant;
    now?: Date;
    assignment?: Partial<CircleAssignmentSettings>;
    pricing?: SlotPricing;
    debts?: MemberDebtsPort;
    completedCircles?: number;
    installments?: readonly InstallmentRecord[];
    originator?: Partial<OriginatorSettings>;
    /** La cola siempre mide con el perfil público (COPAYNI-168); está para poder comprobarlo. */
    trust?: TrustSettings;
    currencies?: CurrencySettings;
    agreements?: MembershipAgreementsPort;
    applicantFor?: (userId: string) => Promise<JoinApplicant>;
    /**
     * Un reloj compartido, para las pruebas que necesitan que el orden de llegada a la cola sea
     * real: con un reloj fijo todas las esperas comparten el instante y el orden lo decide el
     * desempate, que es arbitrario a propósito.
     */
    clock?: ClockPort;
  } = {},
): JoinCircleQueueUseCase {
  const applicant = options.applicant ?? ELIGIBLE;
  return new JoinCircleQueueUseCase(
    joinConfigsFor(options.currencies ?? TEST_CURRENCIES),
    queues,
    circles,
    pricingResolver(options.pricing ?? TEST_PRICING),
    assignmentResolver({ originationMode: 'queue', ...options.assignment }),
    {
      applicantFor: options.applicantFor ?? (() => Promise.resolve(applicant)),
    },
    options.debts ?? NO_DEBTS,
    cycleSettingsResolver(),
    historyWith(options.completedCircles ?? 1, options.installments ?? paidInstallmentsBefore(6)),
    trustResolver(options.trust),
    originatorResolver(options.originator),
    currenciesResolver(options.currencies),
    options.clock ?? new TestClock(options.now ?? JOIN_NOW),
    circleTermsResolver(),
    options.agreements ?? NO_AGREEMENTS,
  );
}

/** Firma del contrato y del pagaré (COPAYNI-89): por defecto no estorba a las pruebas de unión. */
export const NO_AGREEMENTS: MembershipAgreementsPort = {
  openFor: () => Promise.resolve(),
  reissueFor: () => Promise.resolve(true),
  signedFor: () => Promise.resolve(true),
  hasUnsigned: () => Promise.resolve(false),
  expire: () => Promise.resolve([]),
};
