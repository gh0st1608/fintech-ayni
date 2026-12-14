import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
  ORIGINATOR_SETTINGS_RESOLVER,
  type OriginatorSettingsResolverPort,
  TRUST_SETTINGS_RESOLVER,
  type TrustSettingsResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';
import {
  CIRCLE_TERMS_RESOLVER,
  type CircleTermsResolverPort,
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '../../../parameters/application/slot-pricing-resolver';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import {
  CURRENCIES_RESOLVER,
  type CurrenciesResolverPort,
} from '../../../parameters/application/currencies-resolver';
import { type CurrencySettings } from '../../../../shared/application/ports/currencies.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { Money } from '../../../../shared/domain/value-objects/money';
import { AppError, NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import { Circle, IdempotencyKeyReusedError } from '../../domain/entities/circle';
import {
  CircleQueue,
  CircleQueueDisabledError,
  type QueueEntry,
} from '../../domain/entities/circle-queue';
import { nextStart } from '../../domain/services/circle-start';
import {
  assertCadenceEnabled,
  assertSupportedByClient,
  clientCadences,
} from '../../domain/services/client-capability';
import { applicantIn, assertCanJoin } from '../../domain/services/join-eligibility';
import { assertCanOriginate } from '../../domain/services/originator-policy';
import {
  priceOf,
  quoteOf,
  type SlotPricing,
  type SlotQuote,
} from '../../domain/services/slot-pricing';
import { assertSlotAllowed, type TrustSettings } from '../../domain/services/trust-policy';
import { Cadence, type CadenceId } from '../../domain/value-objects/cadence';
import { CircleBasket } from '../../domain/value-objects/circle-basket';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { CIRCLE_REPOSITORY, type CircleRepositoryPort } from '../ports/circle-repository.port';
import {
  CIRCLE_QUEUE_REPOSITORY,
  type CircleQueueRepositoryPort,
  type QueueOutcome,
  type StoredQueueEntry,
} from '../ports/circle-queue-repository.port';
import { JOIN_ELIGIBILITY, type JoinEligibilityPort } from '../ports/join-eligibility.port';
import {
  JOIN_CONFIG_REPOSITORY,
  type JoinConfigRepositoryPort,
} from '../ports/join-config-repository.port';
import { MEMBER_DEBTS, type MemberDebtsPort } from '../ports/member-debts.port';
import { MEMBER_HISTORY, type MemberHistoryPort } from '../ports/member-history.port';
import {
  MEMBERSHIP_AGREEMENTS,
  type MembershipAgreementsPort,
} from '../ports/membership-agreements.port';
import { agreementTermsFor } from './agreement-terms';
import { type CircleAssignmentSettings } from './assignment-settings';
import { type CircleCycleSettings, delinquencyFor } from './cycle-settings';
import { MemberBlockedError } from './join-circle.use-case';
import { monthlyPayInOf } from './monthly-commitment';
import { offeredPayout } from './offered-payout';
import { originatorProfileOf } from './originator';
import { trustProfileOf } from './trust';

export interface JoinCircleQueueCommand {
  userId: string;
  payoutAmount: number;
  /** Moneda del Game'ya; la oficial si no se indica. */
  currency?: string;
  months: number;
  /** Frecuencia pedida; la mensual si no se indica. */
  cadence?: CadenceId;
  /** Cadencias que el cliente declara soportar (COPAYNI-115). La cabecera la lee el controlador. */
  supportedCadences?: readonly CadenceId[];
  position: number;
  idempotencyKey: string;
  /** Versión de los términos que la persona aceptó (COPAYNI-86). */
  termsVersion: string;
}

export interface CircleQueueResult {
  /**
   * En qué quedó la espera: `waiting` sigue en la cola, `born` se convirtió en la membresía de
   * una junta que ya existe, `released` se liberó (salió, o al nacer la junta ya no era elegible).
   */
  status: QueueOutcome;
  basket: CircleBasket;
  position: number;
  /** Cuántas esperas faltan para que la junta nazca; 0 cuando ya nació. */
  missing: number;
  /** Turnos que siguen libres en la cola, para que la app muestre qué queda por cubrir. */
  availablePositions: number[];
  /** La junta que nació con esta espera, o `null` mientras no exista. */
  circleId: string | null;
  /**
   * Condiciones de la junta. Mientras se espera son **indicativas**: son las que tendría si
   * naciera hoy, y su fecha de arranque se recalcula cuando nace de verdad, porque se cuenta
   * desde el día del nacimiento. Lo que no cambia es la cesta: pozo, moneda, turnos y cadencia.
   */
  terms: CircleTerms;
  /**
   * Precio del turno. Igual que los términos, es indicativo mientras se espera: el precio se
   * congela al nacer la junta (COPAYNI-55), con las reglas vigentes ese día. Es la diferencia
   * real frente a unirse a una junta que ya existe, donde se congela en el acto.
   */
  quote: SlotQuote;
  /** `false` en un reintento con la misma clave y al consultar la cola. */
  created: boolean;
}

/** Lo que hace falta para decidir sobre una espera, resuelto una vez por petición. */
interface Vigente {
  settings: CircleCycleSettings;
  assignment: CircleAssignmentSettings;
  trust: TrustSettings;
  pricing: SlotPricing;
  /** Monedas y tipos de cambio vigentes (COPAYNI-167): deciden la moneda de la cesta. */
  currencies: CurrencySettings;
}

/**
 * Apuntarse a la cola de una cesta, y hacer **nacer la junta con todos sus integrantes** cuando se
 * completa (COPAYNI-157).
 *
 * El problema: hoy originar crea una junta de una persona que queda abierta esperando a llenarse.
 * El emparejamiento exige pozo, turnos, cadencia y moneda, así que cada combinación es una cola
 * aparte —81 con el catálogo de dev—, y con pocos usuarios lo que se produce no son juntas que
 * arrancan sino juntas de una persona que no arrancan nunca. Esta cola invierte el orden: primero
 * se reúnen los integrantes, después existe la junta. Es la otra mitad del problema de densidad
 * que COPAYNI-155 ataca uniendo cestas vecinas.
 *
 * Decisiones que gobiernan este caso de uso:
 *
 * - **El turno se elige al apuntarse**, no al nacer la junta: decide el tipo de puesto y por tanto
 *   el precio, y asignarlo al nacer cambiaría lo que cada uno aceptó.
 * - **Una persona espera en una sola cola.** El límite de pay-in es mensual y de la persona, así
 *   que dos colas que se completaran el mismo día podrían comprometerla de más sin que ninguna de
 *   las dos lo hubiera podido ver.
 * - **Al nacer se revalida a todo el mundo** con las reglas de hoy, como si se uniera en ese
 *   momento: entre apuntarse y nacer pueden pasar semanas, y en ese tiempo alguien puede quedar
 *   con una deuda por impago o haberse comprometido en otra junta. A quien ya no cumple se le
 *   **libera** la espera, con su motivo, y la junta no nace: su turno queda libre para otra
 *   persona. Es la razón de que apuntarse valide lo mismo que unirse: lo que no pasa el filtro hoy
 *   no debería entrar en una cola de la que va a salir.
 * - **El permiso para originar (COPAYNI-153) es de quien abre la cesta.** Quien llega a una cola
 *   que ya tiene gente se está uniendo, no originando, y por eso no se le pide perfil. La junta
 *   que nace registra como originadora a la primera persona que esperó.
 */
@Injectable()
export class JoinCircleQueueUseCase {
  private readonly logger = new Logger('Circles');

  constructor(
    @Inject(JOIN_CONFIG_REPOSITORY) private readonly joinConfigs: JoinConfigRepositoryPort,
    @Inject(CIRCLE_QUEUE_REPOSITORY) private readonly queues: CircleQueueRepositoryPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(SLOT_PRICING_RESOLVER) private readonly pricing: SlotPricingResolverPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
    @Inject(JOIN_ELIGIBILITY) private readonly eligibility: JoinEligibilityPort,
    @Inject(MEMBER_DEBTS) private readonly debts: MemberDebtsPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
    @Inject(MEMBER_HISTORY) private readonly history: MemberHistoryPort,
    @Inject(TRUST_SETTINGS_RESOLVER) private readonly trust: TrustSettingsResolverPort,
    @Inject(ORIGINATOR_SETTINGS_RESOLVER)
    private readonly originator: OriginatorSettingsResolverPort,
    @Inject(CURRENCIES_RESOLVER) private readonly currencies: CurrenciesResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(CIRCLE_TERMS_RESOLVER) private readonly termsSettings: CircleTermsResolverPort,
    @Inject(MEMBERSHIP_AGREEMENTS) private readonly agreements: MembershipAgreementsPort,
  ) {}

  async execute(command: JoinCircleQueueCommand): Promise<CircleQueueResult> {
    // Todo lo vigente de una vez y pasado hacia abajo (COPAYNI-133): apuntarse puede acabar
    // escribiendo una junta entera, así que tiene que decidirlo todo con una sola foto.
    const [settings, termsSettings, assignment, trust, pricing, currencies] = await Promise.all([
      this.cycleSettings.current(),
      this.termsSettings.current(),
      this.assignment.current(),
      this.trust.current(),
      this.pricing.current(),
      this.currencies.current(),
    ]);
    if (assignment.originationMode !== 'queue') throw new CircleQueueDisabledError();
    const vigente: Vigente = { settings, assignment, trust, pricing, currencies };

    const previous = await this.previous(command, vigente);
    if (previous) return previous;
    if (command.termsVersion !== termsSettings.version) {
      throw new ValidationError('Acepta los términos vigentes del círculo', {
        termsVersion: 'outdated',
      });
    }

    const joinConfig = await this.joinConfigs.getForUser(command.userId, command.currency);
    const payout = offeredPayout(joinConfig, command.payoutAmount, command.months);
    const cadence = command.cadence ? Cadence.parse(command.cadence) : Cadence.default;
    assertCadenceEnabled(cadence, assignment.cadences);
    // La misma puerta que al unirse: un cliente que no sabe dibujar una cadencia no debe acabar
    // esperando en una cola de esa cadencia (COPAYNI-115).
    assertSupportedByClient(cadence, clientCadences(command.supportedCadences));
    const basket = CircleBasket.of({ payout, turns: command.months, cadence });

    const queue = await this.queues.queueOf(basket);
    if (queue.entries.length === 0) {
      // Abrir la cesta **es** originar (COPAYNI-153). Quien llega después se une a algo que ya
      // existe, aunque todavía no sea una junta, y por eso no se le pide el perfil.
      const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
      /*
       * Con el perfil de la pública, y escrito en claro (COPAYNI-163): una cola es el pool de
       * desconocidos: quien abre la cesta fija las condiciones que aceptará quien llegue después
       * sin conocerlo, que es exactamente el caso en que la garantía tiene que ser el historial.
       * Una junta privada no se llena así —se llena por invitación—, así que este camino no tiene
       * una visibilidad que recibir.
       */
      assertCanOriginate(
        await originatorProfileOf(command.userId, this.history, settings, today),
        await this.originator.current(),
        'public',
      );
    }

    const terms = indicativeTerms(basket, assignment, this.clock.now());
    const quote = await this.assertEligible(command.userId, terms, command.position, vigente);
    const entry: QueueEntry = {
      id: randomUUID(),
      userId: command.userId,
      position: command.position,
      idempotencyKey: command.idempotencyKey,
      termsVersion: command.termsVersion,
      enqueuedAt: this.clock.now(),
    };
    // Valida contra lo leído —turno dentro del rango, libre, y la persona no repetida— antes de
    // escribir; la barrera ante dos solicitudes simultáneas son los índices del repositorio.
    queue.enqueue(entry);
    try {
      await this.queues.enqueue(basket, entry);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      /*
       * Perdió una carrera. Si la ganó **el mismo pedido** —la misma persona con la misma clave,
       * enviado dos veces a la vez—, lo que corresponde es responder la espera que ganó, no un
       * conflicto: es el mismo criterio que al unirse.
       *
       * Se mira por la clave y no por el error porque el error depende de qué índice salte
       * primero, y los tres índices se violan a la vez en ese caso: el del turno, el de la
       * persona que espera y el de la clave. Fiarse de que sea uno concreto sería fiarse del
       * orden en que PostgreSQL los comprueba.
       */
      const raced = await this.previous(command, vigente);
      if (raced) return raced;
      throw error;
    }
    this.logger.log({
      event: 'circles.queue_joined',
      userId: command.userId,
      position: entry.position,
      turns: basket.turns,
      cadence: basket.cadence.id,
      waiting: queue.entries.length,
    });

    return this.settle(basket, entry, quote, vigente);
  }

  /**
   * La respuesta a un reintento con la misma clave, o `null` si es la primera vez.
   *
   * Se responde la espera que ya existe antes de volver a validar nada, como al unirse: la
   * elegibilidad pudo cambiar desde entonces, pero la espera —o la membresía en que se convirtió—
   * ya existe. Una clave reutilizada con otros datos se rechaza.
   */
  private async previous(
    command: JoinCircleQueueCommand,
    vigente: Vigente,
  ): Promise<CircleQueueResult | null> {
    const entry = await this.queues.findByKey(command.userId, command.idempotencyKey);
    if (!entry) return null;
    const payout = Money.of(command.payoutAmount, command.currency ?? vigente.currencies.official);
    if (
      entry.position !== command.position ||
      entry.basket.turns !== command.months ||
      !entry.basket.payout.equals(payout)
    ) {
      throw new IdempotencyKeyReusedError();
    }
    if (entry.outcome === 'born' && entry.circleId) {
      // Como al unirse: abrir el acuerdo es idempotente y volver a intentarlo sanea una junta
      // cuyos pagarés no se alcanzaron a abrir (COPAYNI-89).
      await this.reopenAgreement(entry, vigente);
    }
    return this.resultOf(entry, vigente, false);
  }

  /** Vuelve a abrir el acuerdo del integrante, con el precio que su membresía tiene congelado. */
  private async reopenAgreement(entry: StoredQueueEntry, vigente: Vigente): Promise<void> {
    const circle = entry.circleId === null ? null : await this.circles.findById(entry.circleId);
    const membership = circle?.memberships.find((member) => member.userId === entry.userId);
    if (!circle || !membership) return;
    await this.openAgreement(
      entry.userId,
      circle,
      quoteOf(circle.terms, membership.position, membership.price),
      vigente,
    );
  }

  /**
   * Todo lo que se le exige a quien va a ocupar un turno, y devuelve su precio.
   *
   * Es el mismo filtro que unirse a una junta existente, y en el mismo orden: deuda por impago,
   * regla de confianza del tipo de puesto y elegibilidad con el límite de pay-in mensual. Se usa
   * dos veces —al apuntarse y al nacer la junta— y es a propósito: si la cola no exigiera lo mismo
   * que la membresía, acumularía gente que no va a poder ser miembro.
   */
  private async assertEligible(
    userId: string,
    terms: CircleTerms,
    position: number,
    { settings, trust, pricing, currencies }: Vigente,
  ): Promise<SlotQuote> {
    await this.assertNotBlocked(userId, currencies);
    const quote = pricing.quote(terms, position);
    const profile = await trustProfileOf(userId, this.eligibility, this.history);
    /*
     * La cola declara `public` explícitamente (COPAYNI-168): una cesta junta a desconocidos que
     * coincidieron en condiciones, y la junta que nace de ella no la invitó nadie. La relajación
     * de la junta privada se apoya en que el originador elige a los miembros, y aquí no los elige.
     */
    assertSlotAllowed(quote.type, profile, trust, 'public');
    const applicant = await this.eligibility.applicantFor(userId);
    assertCanJoin(
      applicantIn(applicant, terms.currency, currencies.rates),
      terms.payout,
      await monthlyPayInOf({
        userId,
        terms,
        installments: quote.installments,
        currency: terms.currency,
        dueDay: settings.dueDay,
        circles: this.circles,
        currencies,
      }),
    );
    return quote;
  }

  private async assertNotBlocked(userId: string, currencies: CurrencySettings): Promise<void> {
    const debts = await this.debts.openDebtsOf(userId);
    const [first] = debts;
    if (!first) return;
    const currency = debts.every(({ overdue }) => overdue.currency === first.overdue.currency)
      ? first.overdue.currency
      : currencies.official;
    const { rates } = currencies;
    const amountDue = debts.reduce(
      (total, { overdue, lateFee }) =>
        total
          .add(rates.convert(overdue, currency, 'up'))
          .add(rates.convert(lateFee, currency, 'up')),
      Money.zero(currency),
    );
    throw new MemberBlockedError(amountDue);
  }

  /**
   * Relee la cola con la espera recién guardada dentro y, si está completa, hace nacer la junta.
   *
   * Se relee en lugar de confiar en lo que se leyó antes de escribir: entre la lectura y la
   * inserción pudo apuntarse alguien más, y el que completa la cola es quien la ve completa.
   */
  private async settle(
    basket: CircleBasket,
    entry: QueueEntry,
    quote: SlotQuote,
    vigente: Vigente,
  ): Promise<CircleQueueResult> {
    const queue = await this.queues.queueOf(basket);
    if (!queue.isComplete()) return this.waitingResult(basket, entry, quote, vigente, queue);
    if (await this.giveBirth(queue, vigente)) {
      const converted = await this.queues.findByKey(entry.userId, entry.idempotencyKey);
      if (converted) return this.resultOf(converted, vigente, true);
    }
    // No nació —alguien quedó fuera, o se adelantó otra solicitud—: lo que se responde es el
    // estado real de la cola, releído, y no el que se esperaba.
    return this.waitingResult(basket, entry, quote, vigente, await this.queues.queueOf(basket));
  }

  /**
   * Hace nacer la junta con todos los integrantes de la cola. `true` si nació.
   *
   * Revalida a cada uno con las reglas de hoy, como si se uniera ahora. A quien ya no cumple se le
   * libera la espera —con el motivo— y **nadie nace**: la junta tiene que nacer completa, así que
   * el turno liberado queda esperando a otra persona. Es un efecto sobre la espera de un tercero
   * dentro de la petición de quien completó la cola, y es deliberado: la alternativa es una cola
   * que se queda completa para siempre sin poder convertirse en nada.
   */
  private async giveBirth(queue: CircleQueue, vigente: Vigente): Promise<boolean> {
    const { basket } = queue;
    const terms = indicativeTerms(basket, vigente.assignment, this.clock.now());
    const ready: { entry: QueueEntry; quote: SlotQuote }[] = [];
    const rejected: { entry: QueueEntry; error: AppError }[] = [];
    for (const entry of queue.entries) {
      try {
        ready.push({
          entry,
          quote: await this.assertEligible(entry.userId, terms, entry.position, vigente),
        });
      } catch (error) {
        // Solo lo que es una regla de negocio incumplida: un fallo de infraestructura no es
        // motivo para dejar a nadie fuera de su junta, y tiene que propagarse.
        if (!(error instanceof AppError)) throw error;
        rejected.push({ entry, error });
      }
    }
    if (rejected.length > 0) {
      for (const { entry, error } of rejected) {
        await this.queues.release(entry.id, 'not_eligible');
        this.logger.warn({
          event: 'circles.queue_released',
          userId: entry.userId,
          position: entry.position,
          reason: 'not_eligible',
          code: error.code,
        });
      }
      return false;
    }

    const first = queue.entries[0];
    const circle = Circle.open({
      id: randomUUID(),
      terms,
      // Quien abrió la cesta es quien la originó: es a quien se le pidió el perfil (COPAYNI-153).
      originatedBy: first?.userId ?? null,
    });
    for (const { entry, quote } of ready) {
      circle.join({
        userId: entry.userId,
        position: entry.position,
        idempotencyKey: entry.idempotencyKey,
        price: priceOf(quote),
        // La que cada uno aceptó al apuntarse, no la de hoy: es lo mismo que ocurre en una junta
        // cuyos miembros se unieron en semanas distintas (COPAYNI-86).
        termsVersion: entry.termsVersion,
      });
    }
    const born = await this.queues.born({
      basket,
      circle,
      entryIds: ready.map(({ entry }) => entry.id),
    });
    if (!born) return false;

    /*
     * Los pagarés, uno por integrante. Se abren después de que la junta exista porque referencian
     * su identificador, y un fallo aquí **no** deshace el nacimiento: la junta nació, y eso es un
     * hecho. Lo que queda es un acuerdo sin abrir, que se sanea solo en cuanto esa persona
     * reintenta —abrirlo es idempotente— y que se registra para poder repararlo si no reintenta.
     */
    for (const { entry, quote } of ready) {
      try {
        await this.openAgreement(entry.userId, circle, quote, vigente);
      } catch (error) {
        this.logger.error({
          event: 'circles.queue_agreement_failed',
          userId: entry.userId,
          circleId: circle.id,
          position: entry.position,
          error: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
    this.logger.log({
      event: 'circles.born_from_queue',
      circleId: circle.id,
      members: ready.length,
      turns: basket.turns,
      cadence: basket.cadence.id,
      originatedBy: first?.userId ?? null,
    });
    return true;
  }

  /** Abre el contrato y el pagaré pendientes de firma de un integrante (COPAYNI-89). */
  private openAgreement(
    userId: string,
    circle: Circle,
    quote: SlotQuote,
    { settings }: Vigente,
  ): Promise<void> {
    const { terms } = circle;
    return this.agreements.openFor({
      userId,
      circleId: circle.id,
      position: quote.position,
      terms: agreementTermsFor({
        terms,
        position: quote.position,
        quote,
        dueDay: settings.dueDay,
        // La que rige (COPAYNI-165). Una junta que acaba de nacer no tiene nada congelado, así
        // que aquí es siempre la vigente; se pregunta igual que en la unión para que el día que
        // una cola pueda nacer sobre algo ya fijado no haya que acordarse de este sitio.
        delinquency: circle.delinquencyUnder(delinquencyFor(settings, terms.cadence)),
      }),
    });
  }

  /** La espera recién guardada, con lo que falta para que la junta nazca. */
  private waitingResult(
    basket: CircleBasket,
    entry: QueueEntry,
    quote: SlotQuote,
    vigente: Vigente,
    queue: CircleQueue,
  ): CircleQueueResult {
    return {
      status: 'waiting',
      basket,
      position: entry.position,
      circleId: null,
      terms: indicativeTerms(basket, vigente.assignment, this.clock.now()),
      quote,
      // Solo lo llama el camino que acaba de escribir la espera; un reintento pasa por `previous`.
      created: true,
      ...queueState(queue),
    };
  }

  /** El estado de una espera guardada, releyendo su cola para decir cuánto falta. */
  private resultOf(
    entry: StoredQueueEntry,
    vigente: Vigente,
    created: boolean,
  ): Promise<CircleQueueResult> {
    return queueResultOf({
      entry,
      queues: this.queues,
      circles: this.circles,
      pricing: vigente.pricing,
      terms: indicativeTerms(entry.basket, vigente.assignment, this.clock.now()),
      created,
    });
  }
}

/**
 * Las condiciones que tendría la junta de esa cesta si naciera hoy.
 *
 * El arranque se cuenta desde hoy (`nextStart`), así que **no** puede formar parte de la cesta: si
 * lo fuera, quien se apunta hoy y quien se apunta en tres semanas estarían en dos colas distintas
 * que no se juntarían nunca. La consecuencia es que lo que se muestra mientras se espera es
 * indicativo, y lo definitivo se fija al nacer la junta.
 */
function indicativeTerms(
  basket: CircleBasket,
  assignment: CircleAssignmentSettings,
  now: Date,
): CircleTerms {
  const today = LocalDate.fromDate(now, assignment.timeZone);
  return basket.termsStarting(
    nextStart(today, basket.cadence, assignment.startOffsetMonths, assignment.minJoinWindowDays),
  );
}

/**
 * El estado de una espera guardada: su desenlace, lo que falta y lo que pagaría.
 *
 * Es una función y no un método porque la comparten apuntarse y consultar la cola, y lo que
 * necesita son datos: cuando la espera ya se convirtió, los términos y el precio son los de la
 * junta y su membresía —lo congelado, no lo cotizado hoy—; mientras espera, los indicativos.
 */
async function queueResultOf(params: {
  entry: StoredQueueEntry;
  queues: CircleQueueRepositoryPort;
  circles: CircleRepositoryPort;
  pricing: SlotPricing;
  /** Los indicativos de hoy, para una espera que todavía no es membresía. */
  terms: CircleTerms;
  created: boolean;
}): Promise<CircleQueueResult> {
  const { entry, queues, circles, pricing, created } = params;
  const circle = entry.circleId === null ? null : await circles.findById(entry.circleId);
  const membership = circle?.memberships.find((member) => member.userId === entry.userId);
  const terms = circle?.terms ?? params.terms;
  const quote =
    circle && membership
      ? quoteOf(circle.terms, membership.position, membership.price)
      : pricing.quote(terms, entry.position);
  return {
    status: entry.outcome,
    basket: entry.basket,
    position: entry.position,
    circleId: entry.circleId,
    terms,
    quote,
    created,
    // Lo que falta solo tiene sentido mientras se espera: una espera convertida o liberada ya no
    // reserva ningún turno, y releer su cola contaría la de quien la ocupe ahora.
    ...(entry.outcome === 'waiting'
      ? queueState(await queues.queueOf(entry.basket))
      : { missing: 0, availablePositions: [] }),
  };
}

/** Lo que falta y lo que queda libre, para que la app pueda dibujar la cola. */
function queueState(queue: CircleQueue): { missing: number; availablePositions: number[] } {
  return { missing: queue.missing, availablePositions: queue.availablePositions() };
}

/** Salir de la cola antes de que la junta nazca (COPAYNI-157): libera el turno reservado. */
@Injectable()
export class LeaveCircleQueueUseCase {
  private readonly logger = new Logger('Circles');

  constructor(
    @Inject(CIRCLE_QUEUE_REPOSITORY) private readonly queues: CircleQueueRepositoryPort,
  ) {}

  async execute(userId: string): Promise<void> {
    const entry = await this.queues.waitingOf(userId);
    if (!entry) {
      throw new NotFoundError('No estás esperando en ninguna cola', 'QUEUE_ENTRY_NOT_FOUND');
    }
    // `false` si otra solicitud la liberó o la convirtió entre la lectura y el borrado: quien
    // consulta vuelve a ver el estado real, y salir dos veces no es un error distinto.
    const released = await this.queues.release(entry.id, 'left');
    if (!released) {
      throw new NotFoundError('No estás esperando en ninguna cola', 'QUEUE_ENTRY_NOT_FOUND');
    }
    this.logger.log({
      event: 'circles.queue_released',
      userId,
      position: entry.position,
      reason: 'left',
    });
  }
}

/**
 * La cola en la que la persona espera, o `null` si no espera en ninguna (COPAYNI-157).
 *
 * Solo lo que espera. Cuando la junta nace, la espera deja de ser una cola y pasa a ser una
 * membresía: lo que hay que mostrar entonces es la junta, que ya aparece en «mis juntas», y
 * seguir devolviéndola aquí haría que la app dibujara dos veces la misma cosa.
 */
@Injectable()
export class GetMyCircleQueueUseCase {
  constructor(
    @Inject(CIRCLE_QUEUE_REPOSITORY) private readonly queues: CircleQueueRepositoryPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(SLOT_PRICING_RESOLVER) private readonly pricing: SlotPricingResolverPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(userId: string): Promise<CircleQueueResult | null> {
    const entry = await this.queues.waitingOf(userId);
    if (!entry) return null;
    // Las reglas **vigentes** (COPAYNI-133): esta pantalla cotiza un puesto que todavía no se ha
    // congelado, así que un cambio publicado tiene que notarse aquí desde su vigencia.
    const [pricing, assignment] = await Promise.all([
      this.pricing.current(),
      this.assignment.current(),
    ]);
    return queueResultOf({
      entry,
      queues: this.queues,
      circles: this.circles,
      pricing,
      terms: indicativeTerms(entry.basket, assignment, this.clock.now()),
      created: false,
    });
  }
}
