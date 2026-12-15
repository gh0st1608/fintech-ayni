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

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import {
  CURRENCIES_RESOLVER,
  type CurrenciesResolverPort,
} from '../../../parameters/application/currencies-resolver';
import { type CurrencySettings } from '../../../../shared/application/ports/currencies.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { Money } from '../../../../shared/domain/value-objects/money';
import { ConflictError, NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import {
  Circle,
  CircleAlreadyStartedError,
  IdempotencyKeyReusedError,
  type Membership,
} from '../../domain/entities/circle';
import { OriginationQueuedError } from '../../domain/entities/circle-queue';
import { nextStart } from '../../domain/services/circle-start';
import {
  assertCadenceEnabled,
  assertSupportedByClient,
  clientCadences,
} from '../../domain/services/client-capability';
import { applicantIn, assertCanJoin } from '../../domain/services/join-eligibility';
import { assertBasketRoom } from '../../domain/services/basket-limit';
import { assertCanOriginate } from '../../domain/services/originator-policy';
import { assertSlotAllowed } from '../../domain/services/trust-policy';
import { originatorProfileOf } from './originator';
import { priceOf, type SlotQuote, quoteOf } from '../../domain/services/slot-pricing';
import { joinQuote } from '../../domain/services/vacancy';
import { Cadence, type CadenceId } from '../../domain/value-objects/cadence';
import {
  type CircleReach,
  type CircleVisibility,
  DEFAULT_CIRCLE_VISIBILITY,
} from '../../domain/value-objects/circle-visibility';
import { CircleTerms } from '../../domain/value-objects/circle-terms';
import {
  CIRCLE_REPOSITORY,
  type CircleRepositoryPort,
  IdempotencyKeyExistsError,
  type OriginatedCirclesCriteria,
} from '../ports/circle-repository.port';
import { JOIN_ELIGIBILITY, type JoinEligibilityPort } from '../ports/join-eligibility.port';
import { MEMBER_DEBTS, type MemberDebtsPort } from '../ports/member-debts.port';
import { MEMBER_HISTORY, type MemberHistoryPort } from '../ports/member-history.port';
import {
  MEMBERSHIP_AGREEMENTS,
  type MembershipAgreementsPort,
} from '../ports/membership-agreements.port';
import { agreementTermsFor } from './agreement-terms';
import {
  CIRCLE_TERMS_RESOLVER,
  type CircleTermsResolverPort,
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import { type CircleCycleSettings, delinquencyFor } from './cycle-settings';
import { trustProfileOf } from './trust';
import {
  JOIN_CONFIG_REPOSITORY,
  type JoinConfigRepositoryPort,
} from '../ports/join-config-repository.port';
import { type CircleAssignmentSettings } from './get-available-slots.use-case';
import { monthlyPayInOf } from './monthly-commitment';
import { offeredPayout } from './offered-payout';
import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '../../../parameters/application/slot-pricing-resolver';

/**
 * El usuario fue expulsado por impago y no pagó lo vencido más el cargo por mora (COPAYNI-57).
 * `amountDue` va en unidades menores, como el resto de los montos del contrato.
 */
export class MemberBlockedError extends ConflictError {
  constructor(amountDue: Money) {
    super('MEMBER_BLOCKED', 'Tienes una deuda por impago: págala para unirte a otro círculo', {
      amountDue: String(amountDue.amount),
      currency: amountDue.currency,
    });
  }
}

/**
 * Qué se está pidiendo (COPAYNI-152): unirse a una junta que existe, u originar una nueva.
 *
 * Antes era implícito —`circleId: null` quería decir «ábrela»— y por eso no había nada a lo que
 * aplicar un permiso ni nada que contar. Declararlo es el requisito del perfil habilitado
 * (COPAYNI-153) y del tope por cesta (COPAYNI-156).
 */
export const JOIN_INTENTS = ['join', 'originate'] as const;

export type JoinIntent = (typeof JOIN_INTENTS)[number];

export interface JoinCircleCommand {
  userId: string;
  /** Círculo que ofreció `slots`, o `null` para abrir uno nuevo con esas condiciones. */
  circleId: string | null;
  /**
   * La intención declarada. Ausente es el **camino de compatibilidad**: los clientes publicados
   * no la envían, así que un `circleId` nulo sin intención sigue abriendo una junta, con el
   * comportamiento de hoy y una traza que lo identifica. Es temporal y se retira cuando no quede
   * ningún cliente sin declararla.
   */
  intent?: JoinIntent;
  payoutAmount: number;
  /** Moneda del Game'ya (pending-scope M2); la oficial si no se indica. */
  currency?: string;
  months: number;
  /**
   * Frecuencia de pago pedida; la mensual si no se indica (COPAYNI-121). Todavía no la expone la
   * API: elegirla al unirse es COPAYNI-116. Existe aquí para que la bandera de cadencias tenga
   * dónde imponerse el día que llegue, y para poder probarlo.
   */
  cadence?: CadenceId;
  /**
   * Cadencias que el cliente declara soportar (COPAYNI-115); solo la mensual si no declara nada.
   * La cabecera la lee el controlador.
   */
  supportedCadences?: readonly CadenceId[];
  position: number;
  idempotencyKey: string;
  /** Versión de los términos que el usuario aceptó en la confirmación (COPAYNI-86). */
  termsVersion: string;
  /**
   * Si la junta que se abre es pública o privada (COPAYNI-163); pública si no se dice.
   *
   * Solo significa algo con `intent: 'originate'`: al unirse a una junta que existe, la
   * visibilidad es la que esa junta ya tiene y pedir otra no la cambiaría.
   *
   * **Todavía no la expone la API**, igual que `cadence`: declararla al crear es COPAYNI-161, y
   * esa historia está bloqueada por COPAYNI-168 —hoy una familia de cuentas nuevas no podría
   * llenar su junta, así que abrirle la creación le daría una junta privada sin nadie dentro y sin
   * forma de invitar a nadie—. Existe aquí para que el perfil de originación privada tenga dónde
   * aplicarse el día que llegue, y para poder probarlo.
   */
  visibility?: CircleVisibility;
}

/** Una unión ya hecha, con la junta donde está: el reintento necesita las dos. */
interface PreviousJoin {
  circle: Circle;
  result: JoinCircleResult;
}

export interface JoinCircleResult {
  circleId: string;
  terms: CircleTerms;
  membership: Membership;
  quote: SlotQuote;
  /** false si la unión ya existía con la misma clave (reintento). */
  created: boolean;
}

/**
 * Lo que la intención declarada permite pedir (COPAYNI-152).
 *
 * Unirse ya no puede crear una junta por omisión: antes, un `circleId` nulo la creaba fuera cual
 * fuera la intención; ahora quien declara `join` y no dice a cuál recibe un error en lugar de una
 * junta que no pidió. Y originar es un acto propio, que no se declara junto a una junta existente.
 */
function assertIntentShape(command: JoinCircleCommand): void {
  if (command.intent === 'join' && command.circleId === null) {
    throw new ValidationError('Unirse necesita el círculo al que unirse', {
      circleId: 'required_to_join',
    });
  }
  if (command.intent === 'originate' && command.circleId !== null) {
    throw new ValidationError('Originar abre una junta nueva, no se une a una existente', {
      circleId: 'not_allowed_when_originating',
    });
  }
}

/**
 * Confirma la unión a un Game'ya (COPAYNI-31): reserva el slot de forma atómica e idempotente.
 * - Un reintento con la misma clave responde la unión ya hecha, antes de volver a validar: la
 *   elegibilidad pudo cambiar desde entonces, pero la unión ya existe.
 * - Rechaza al expulsado por impago con deuda abierta (MEMBER_BLOCKED, COPAYNI-57).
 * - Valida las condiciones como `slots` (COPAYNI-30) y la elegibilidad del usuario: National ID,
 *   límite mensual y método de cobro (`assertCanJoin`). En un Game'ya en otra moneda, los límites
 *   se convierten con el tipo de cambio fijo (pending-scope M2).
 * - Con `circleId: null` abre el círculo nuevo que ofreció `slots`, con el mismo inicio.
 * - Rechaza un tipo de turno que la regla de confianza no le permite (SLOT_NOT_ALLOWED,
 *   COPAYNI-60).
 * - En un círculo en curso solo se toma un turno vacante, con la puesta al día en las cuotas
 *   (COPAYNI-59); el límite mensual se valida con esas cuotas.
 * - Guarda con la membresía el precio del slot (COPAYNI-55): un reintento responde ese precio
 *   aunque las reglas hayan cambiado.
 * - Exige aceptar los términos vigentes (COPAYNI-86) y guarda la versión con la membresía.
 * - El repositorio inserta con unicidad: si otra solicitud tomó el slot entre la lectura y la
 *   escritura, responde SLOT_TAKEN; si el mismo pedido llegó dos veces, responde la unión que ganó.
 */
@Injectable()
export class JoinCircleUseCase {
  private readonly logger = new Logger('Circles');

  constructor(
    @Inject(JOIN_CONFIG_REPOSITORY) private readonly joinConfigs: JoinConfigRepositoryPort,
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

  async execute(
    command: JoinCircleCommand,
    /**
     * Con qué derecho se nombra la junta (COPAYNI-162). Por sí misma, salvo que quien llame haya
     * comprobado una invitación a **esa** junta.
     *
     * Argumento aparte y no un campo del comando, aunque el comando sea el sitio natural: el
     * controlador construye el comando con `...body`, así que un campo con este poder viajaría a
     * un milímetro de la petición. Hoy la lista blanca del validador lo borraría —ningún DTO lo
     * declara—, pero esa defensa está en otro archivo y la escribió otra historia. Como argumento
     * no hay forma de que un cliente lo mande: solo lo pone quien ya leyó la invitación.
     */
    reach: CircleReach = 'own',
  ): Promise<JoinCircleResult> {
    /*
     * Una sola resolución para toda la unión (COPAYNI-133): el día de cobro, la morosidad y la
     * versión de condiciones vigentes. Pedirlas una vez y pasarlas hacia abajo, en lugar de que
     * cada ayudante las pida, mantiene coherente lo que se cotiza, lo que se valida y lo que se
     * estampa en el documento, aunque alguien publique una versión a mitad de la petición.
     */
    /*
     * Todo lo **vigente** de una vez, y pasado hacia abajo (COPAYNI-133). Una unión escribe: crea
     * un precio congelado y firma un pagaré, así que tiene que decidirlo todo con una sola foto de
     * los parámetros. `assignment` se usa en tres sitios —la zona que define «hoy», las cadencias
     * que se pueden crear y el desfase del arranque—, y releerlo en cada uno abriría la
     * posibilidad de abrir una junta con un arranque que no corresponde a la cadencia comprobada.
     */
    const [settings, terms, assignment, trust, currencies] = await Promise.all([
      this.cycleSettings.current(),
      this.termsSettings.current(),
      this.assignment.current(),
      this.trust.current(),
      this.currencies.current(),
    ]);
    const previous = await this.previousJoin(command, currencies);
    if (previous) {
      await this.openAgreements(
        command.userId,
        previous.circle,
        previous.result.membership.position,
        previous.result.quote,
        settings,
      );
      return previous.result;
    }
    // Unos términos que no son los vigentes no valen: la app debe mostrar los nuevos.
    if (command.termsVersion !== terms.version) {
      throw new ValidationError('Acepta los términos vigentes del círculo', {
        termsVersion: 'outdated',
      });
    }
    await this.assertNotBlocked(command.userId, currencies);
    /*
     * Qué pide la solicitud, antes de preguntar si quien la hace puede (COPAYNI-152). Son dos
     * comprobaciones sobre el propio comando, sin leer nada, y van aquí y no dentro de `target`
     * porque las puertas de originar —el permiso y el tope— responden 422 y las adelantarían: una
     * solicitud mal formada acabaría contestada con «ya abriste una junta con esas condiciones»,
     * que es cierto y no es el problema que tiene.
     */
    assertIntentShape(command);

    const joinConfig = await this.joinConfigs.getForUser(command.userId, command.currency);
    const payout = offeredPayout(joinConfig, command.payoutAmount, command.months);
    this.assertCadenceEnabled(command, assignment);
    const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
    /*
     * El permiso para **abrir** una junta (COPAYNI-153). Va antes de cotizar y de escribir: a
     * quien no está habilitado no hay por qué congelarle un precio ni abrirle un pagaré.
     *
     * Solo cuando la intención se declaró. El camino de compatibilidad —`intent` ausente con
     * `circleId` nulo— se queda sin puerta a propósito: los clientes publicados no saben pedir
     * `originate` ni mostrar este error, y cerrarles la creación dejaría sin poder unirse a quien
     * abre la app cuando no hay ninguna junta disponible. Es la misma razón por la que COPAYNI-152
     * mantuvo ese camino vivo, y la puerta lo alcanza cuando se retire, no antes.
     */
    if (command.intent === 'originate') {
      /*
       * Con el perfil de la visibilidad que se pide (COPAYNI-163). Una junta privada no exige
       * haber terminado una junta antes: allí el originador elige a los miembros y los miembros lo
       * conocen, así que la garantía la aporta el grupo y no el historial que la plataforma tiene
       * de él. El resto del perfil es el mismo, y la mora activa la cortó `assertNotBlocked`.
       */
      assertCanOriginate(
        await originatorProfileOf(command.userId, this.history, settings, today),
        await this.originator.current(),
        command.visibility ?? DEFAULT_CIRCLE_VISIBILITY,
      );
      /*
       * Y el tope de juntas abiertas en la misma cesta (COPAYNI-156). Va junto al permiso y por la
       * misma razón: antes de cotizar y de escribir. Se cuenta por `originated_by`, así que solo
       * cuentan las juntas que esta persona declaró abrir.
       *
       * **Hueco conocido:** no cuenta las juntas de esa cesta en las que la persona es miembro sin
       * haberlas abierto. Es, de hecho, el camino por el que alguien llega a crear una segunda
       * junta de su cesta: `fill_oldest` no le puede ofrecer la que ya tiene, porque un usuario
       * ocupa un solo turno. Contar membresías en lugar de originaciones cerraría ese hueco y
       * cambiaría lo que el tope significa —«en cuántas juntas iguales participas» en vez de
       * «cuántas abriste»—, y eso es una decisión del PO, anotada en docs/api/circles.md.
       */
      assertBasketRoom(
        await this.circles.countOpenOriginated(this.basketOf(command, payout, assignment, today)),
        assignment.maxOpenOriginatedPerBasket,
      );
    }
    const { circle, isNew } = await this.target(command, payout, assignment, reach);
    // Unirse por identificador es la otra puerta a una cadencia que la app no sabe mostrar.
    assertSupportedByClient(circle.terms.cadence, clientCadences(command.supportedCadences));
    // Las reglas vigentes: unirse **crea** un precio, y es el momento en que un cambio
    // publicado tiene que notarse (COPAYNI-133).
    const quote = joinQuote(
      await this.pricing.current(),
      circle,
      command.position,
      today,
      settings.dueDay,
    );
    const applicant = await this.eligibility.applicantFor(command.userId);
    assertCanJoin(
      applicantIn(applicant, payout.currency, currencies.rates),
      payout,
      // El compromiso mensual de la persona, con este puesto incluido (COPAYNI-110). Vive en su
      // propio módulo desde COPAYNI-157: la cola lo evalúa igual, y allí la junta todavía no
      // existe, así que lo que recibe son los términos y las cuotas, no un `Circle`.
      await monthlyPayInOf({
        userId: command.userId,
        terms: circle.terms,
        installments: quote.installments,
        currency: payout.currency,
        dueDay: settings.dueDay,
        circles: this.circles,
        currencies,
      }),
    );
    const profile = await trustProfileOf(command.userId, this.eligibility, this.history);
    /*
     * La visibilidad es la de **la junta**, no la que pidió el comando (COPAYNI-168). Son la misma
     * cosa al abrirla, y distintas al unirse a una que ya existe: ahí manda lo que está guardado,
     * porque la regla que se relaja es la del grupo que invita y no la del cliente que pregunta.
     * Tomarla de `command.visibility` dejaría que una petición declarara `private` sobre una junta
     * pública y se ahorrara el comprobante de ingresos.
     */
    assertSlotAllowed(quote.type, profile, trust, circle.visibility);

    const { userId, position, idempotencyKey, termsVersion } = command;
    const { membership } = circle.join({
      userId,
      position,
      idempotencyKey,
      price: priceOf(quote),
      termsVersion,
    });
    try {
      if (isNew) {
        /*
         * El tope vuelve a comprobarse aquí dentro, bajo el cerrojo de la cesta (COPAYNI-156). La
         * comprobación de arriba contesta antes de cotizar y de abrir un pagaré, pero lee fuera de
         * la transacción: dos peticiones simultáneas la pasan las dos. Solo se pasa el guardián
         * cuando se declaró la intención, que es lo mismo que gobierna el tope.
         */
        await this.circles.create(
          circle,
          command.intent === 'originate'
            ? {
                criteria: this.basketOf(command, payout, assignment, today),
                limit: assignment.maxOpenOriginatedPerBasket,
              }
            : undefined,
        );
      } else await this.circles.addMembership(circle.id, membership);
    } catch (error) {
      if (!(error instanceof IdempotencyKeyExistsError)) throw error;
      // Ganó otra solicitud con la misma clave: se responde esa unión, o se rechaza si la
      // clave se usó con otros datos (o, en el mismo círculo, la usó otro usuario).
      const raced = await this.previousJoin(command, currencies);
      if (raced) return raced.result;
      throw new IdempotencyKeyReusedError();
    }

    await this.openAgreements(userId, circle, position, quote, settings);

    this.logger.log({
      event: 'circles.joined',
      userId,
      circleId: circle.id,
      position,
      newCircle: isNew,
      replacement: circle.isRunning(),
    });
    return { circleId: circle.id, terms: circle.terms, membership, quote, created: true };
  }

  /**
   * Abre el contrato y el pagaré pendientes de firma (COPAYNI-89): el turno queda reservado y, si
   * no firma dentro del plazo, la tarea diaria lo libera.
   *
   * El error **no se silencia**, y se vuelve a llamar al repetir una unión ya hecha. Sin acuerdo
   * nadie le pediría la firma y, como el checklist de elegibilidad exime a quien se unió antes de
   * COPAYNI-89 (no tiene acuerdos), lo daría por cumplido sin haber firmado nunca. Abrirlo es
   * idempotente, así que el reintento sanea una unión cuyos acuerdos no se alcanzaron a abrir.
   */
  private openAgreements(
    userId: string,
    circle: Circle,
    position: number,
    quote: SlotQuote,
    /** Resueltos por `execute`: el documento declara lo mismo que se cotizó (COPAYNI-133). */
    settings: CircleCycleSettings,
  ): Promise<void> {
    const { terms } = circle;
    return this.agreements.openFor({
      userId,
      circleId: circle.id,
      position,
      terms: agreementTermsFor({
        terms,
        position,
        quote,
        dueDay: settings.dueDay,
        /*
         * La que **rige**, que es la congelada si la junta la congeló y la vigente si no
         * (COPAYNI-165). Quien toma una vacante de una junta en curso recibe la congelada, así
         * que su pagaré declara esa; quien abre una junta o se une a una que no arrancó recibe la
         * de hoy, y la declara igual que antes.
         *
         * Lo decide el agregado, no este caso de uso, y por eso el reintento con la misma clave
         * dice lo mismo que el original: los dos leen el círculo por `findById`, que trae las
         * columnas congeladas, y los dos preguntan igual.
         */
        delinquency: circle.delinquencyUnder(delinquencyFor(settings, terms.cadence)),
      }),
    });
  }

  private async assertNotBlocked(userId: string, currencies: CurrencySettings): Promise<void> {
    const debts = await this.debts.openDebtsOf(userId);
    const [first] = debts;
    if (!first) return;
    // Con deudas en varias monedas, el total va en la oficial, redondeado hacia arriba para no
    // quedarse corto (pending-scope M2).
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
   * La unión ya hecha con esa clave, **con su junta** (COPAYNI-165).
   *
   * El círculo viaja con el resultado porque el reintento vuelve a abrir el pagaré, y para
   * declarar la morosidad que rige hace falta la junta, no solo sus condiciones. Devolverlo aquí
   * es lo que hace que el reintento lea exactamente lo mismo que leyó el original: los dos pasan
   * por `findById`, que trae las columnas congeladas.
   */
  private async previousJoin(
    command: JoinCircleCommand,
    currencies: CurrencySettings,
  ): Promise<PreviousJoin | null> {
    const { userId, idempotencyKey } = command;
    const circle = await this.circles.findByMembershipKey(userId, idempotencyKey);
    const membership = circle?.memberships.find(
      (member) => member.userId === userId && member.idempotencyKey === idempotencyKey,
    );
    if (!circle || !membership) return null;

    const sameCircle =
      command.circleId === null
        ? circle.terms.payout.amount === command.payoutAmount &&
          circle.terms.payout.currency === (command.currency ?? currencies.official) &&
          circle.terms.months === command.months
        : command.circleId === circle.id;
    if (!sameCircle || membership.position !== command.position) {
      throw new IdempotencyKeyReusedError();
    }
    return {
      circle,
      result: {
        circleId: circle.id,
        terms: circle.terms,
        membership,
        quote: quoteOf(circle.terms, membership.position, membership.price),
        created: false,
      },
    };
  }

  /**
   * La cadencia pedida, solo si está habilitada (`CIRCLE_CADENCES_ENABLED`, COPAYNI-121).
   *
   * Es la puerta que separa el despliegue del código de la activación de la funcionalidad:
   * mientras la bandera solo admita la mensual, el producto se comporta como antes de la épica.
   * Una junta que ya existe no pasa por aquí: deshabilitar una cadencia impide crear juntas
   * nuevas, no detiene las que están en curso.
   */
  private assertCadenceEnabled(
    command: JoinCircleCommand,
    assignment: CircleAssignmentSettings,
  ): Cadence {
    const cadence = command.cadence ? Cadence.parse(command.cadence) : Cadence.default;
    assertCadenceEnabled(cadence, assignment.cadences);
    return cadence;
  }

  /** El círculo ofrecido, si sigue admitiendo miembros, o uno nuevo como el que ofreció `slots`. */
  /**
   * La cesta que la solicitud pide: las cuatro condiciones del emparejamiento, más desde cuándo
   * cuenta como abierta y desde qué llenado deja de bloquear (COPAYNI-156).
   *
   * La arma una sola función porque la piden dos sitios —la comprobación temprana y el guardián
   * de la escritura— y tienen que contar exactamente lo mismo: si una mirara otra cesta, la
   * primera dejaría pasar lo que la segunda rechaza, con el pagaré ya abierto.
   */
  private basketOf(
    command: JoinCircleCommand,
    payout: Money,
    assignment: CircleAssignmentSettings,
    today: LocalDate,
  ): OriginatedCirclesCriteria {
    return {
      payout,
      months: command.months,
      cadence: this.assertCadenceEnabled(command, assignment),
      startsAfter: today,
      userId: command.userId,
      overflowFillBps: assignment.overflowFillBps,
    };
  }

  private async target(
    command: JoinCircleCommand,
    payout: Money,
    assignment: CircleAssignmentSettings,
    reach: CircleReach,
  ): Promise<{ circle: Circle; isNew: boolean }> {
    const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
    const currentPeriod = today.period;
    if (command.circleId === null) {
      /*
       * Con la cola encendida, una junta no se abre al instante (COPAYNI-157): nace con todos sus
       * integrantes cuando la cola de su cesta se completa, y el camino es `POST /circles/queue`.
       *
       * La puerta alcanza también al camino de compatibilidad —`intent` ausente con `circleId`
       * nulo—, y es la única puerta que lo alcanza. No es un descuido: dejarlo pasar significaría
       * que los clientes que no declaran intención seguirían abriendo juntas de una persona en la
       * misma cesta en la que otros esperan en cola, que es exactamente lo que el modo excluyente
       * existe para impedir. Es también la razón de que el modo nazca apagado: encenderlo exige
       * que los clientes publicados ya sepan usar la cola.
       */
      if (assignment.originationMode === 'queue') throw new OriginationQueuedError();
      if (command.intent === undefined) {
        // La traza que pide el ticket: mide cuántos clientes siguen sin declarar la intención, y
        // por tanto cuándo se puede retirar este camino.
        this.logger.log({
          event: 'circle.originated_without_intent',
          userId: command.userId,
          cadence: command.cadence ?? Cadence.default.id,
        });
      }
      const cadence = this.assertCadenceEnabled(command, assignment);
      const terms = CircleTerms.create({
        payout,
        turns: command.months,
        cadence,
        startsOn: nextStart(
          today,
          cadence,
          assignment.startOffsetMonths,
          assignment.minJoinWindowDays,
        ),
      });
      return {
        circle: Circle.open({
          id: randomUUID(),
          terms,
          // Solo se registra cuando se declaró: por el camino de compatibilidad nadie dijo que
          // estuviera originando, y anotarlo igual confundiría «abrió una junta» con «le tocó
          // abrirla porque no había ninguna». Ese matiz es el que gobierna el tope por cesta.
          originatedBy: command.intent === 'originate' ? command.userId : null,
          /*
           * La misma visibilidad con la que se midió el permiso, y solo si se declaró la
           * intención: por el camino de compatibilidad nadie pidió abrir nada, así que una junta
           * privada por ahí sería una junta que su propio dueño no sabe que no se ve. Las dos
           * decisiones tienen que leer lo mismo —el permiso y la columna—, porque una junta
           * abierta con el perfil ligero y guardada como pública quedaría en el emparejamiento
           * automático: desconocidos entrando a condiciones que fijó alguien a quien la plataforma
           * no le pidió historial.
           */
          visibility: command.intent === 'originate' ? command.visibility : undefined,
        }),
        isNew: true,
      };
    }

    const circle = await this.circles.findById(command.circleId);
    /*
     * La puerta que faltaba (COPAYNI-164). `joinable()` excluye las privadas de las
     * recomendaciones y del emparejamiento, pero **unirse nombrando la junta no pasa por ahí**:
     * quien tuviera el identificador de una junta privada podía meterse dentro. Es el fallo más
     * grave de la épica —un desconocido en una junta familiar, sin invitación— y no lo cubría el
     * filtro de la consulta, porque aquí no hay consulta que filtrar sino un id que se nombra.
     *
     * Mismo error que un identificador inexistente, por la misma razón que en `slots`.
     *
     * El invitado pasa por aquí con `reach: 'invited'` (COPAYNI-162), y es el único que lo hace:
     * esa clase de acceso no sale de la petición, la pone el caso de uso que ya leyó su
     * invitación en la base de datos.
     */
    if (!circle || !circle.isReachableBy(command.userId, reach)) {
      throw new NotFoundError('No se encontró el círculo', 'CIRCLE_NOT_FOUND');
    }
    if (
      !circle.terms.payout.equals(payout) ||
      circle.terms.months !== command.months ||
      !circle.terms.cadence.equals(this.assertCadenceEnabled(command, assignment))
    ) {
      throw new ValidationError('El círculo no tiene ese payout, esa duración y esa frecuencia', {
        circleId: 'terms_mismatch',
      });
    }
    // En un círculo ya iniciado, el cobro de los primeros slots ya pasó: solo se toman sus
    // vacantes mientras está en curso (COPAYNI-59).
    if (!circle.isRunning() && !circle.terms.startsOnPeriod.isAfter(currentPeriod)) {
      throw new CircleAlreadyStartedError();
    }
    return { circle, isNew: false };
  }
}
