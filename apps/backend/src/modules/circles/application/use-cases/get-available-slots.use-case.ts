import { Inject, Injectable } from '@nestjs/common';

import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
  TRUST_SETTINGS_RESOLVER,
  type TrustSettingsResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Money } from '../../../../shared/domain/value-objects/money';
import { NotFoundError, ValidationError } from '../../../../shared/errors/app-error';
import {
  AlreadyMemberError,
  type Circle,
  CircleAlreadyStartedError,
} from '../../domain/entities/circle';
import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '../../../parameters/application/slot-pricing-resolver';
import { type SlotPricing, type SlotQuote } from '../../domain/services/slot-pricing';
import { nextStart } from '../../domain/services/circle-start';
import { assertSupportedByClient, requestedCadence } from '../../domain/services/client-capability';
import { Cadence, type CadenceId } from '../../domain/value-objects/cadence';
import { type CircleMatch, matchOf } from '../../domain/services/circle-matching';
import { type SlotRestriction, slotRestriction } from '../../domain/services/trust-policy';
import {
  type CircleVisibility,
  DEFAULT_CIRCLE_VISIBILITY,
  isDiscoverable,
} from '../../domain/value-objects/circle-visibility';
import { openVacancies } from '../../domain/services/vacancy';
import { CircleTerms } from '../../domain/value-objects/circle-terms';
import { CIRCLE_REPOSITORY, type CircleRepositoryPort } from '../ports/circle-repository.port';
import { JOIN_ELIGIBILITY, type JoinEligibilityPort } from '../ports/join-eligibility.port';
import { MEMBER_HISTORY, type MemberHistoryPort } from '../ports/member-history.port';
import {
  JOIN_CONFIG_REPOSITORY,
  type JoinConfigRepositoryPort,
} from '../ports/join-config-repository.port';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import { trustProfileOf } from './trust';
import { offeredPayout } from './offered-payout';
import { type CircleAssignmentSettings } from './assignment-settings';

export { type CircleAssignmentSettings };

export interface AvailableSlot extends SlotQuote {
  available: boolean;
  /** Por qué el usuario no puede tomarlo (regla de confianza, COPAYNI-60), o `null`. */
  restriction: SlotRestriction | null;
}

export interface AvailableSlotsResult {
  /** `null`: círculo nuevo, que se crea al unirse el primer miembro (COPAYNI-31). */
  circleId: string | null;
  terms: CircleTerms;
  /**
   * Qué relación tiene la junta ofrecida con lo que se pidió (COPAYNI-155): `exact` coincide,
   * `nearby` tiene otro pozo dentro del margen, `new` es la que todavía no existe.
   *
   * Sin esto el cliente no podría distinguir «esta es tu junta» de «no había ninguna con tu
   * monto, mira esta otra»: los dos casos devuelven un `circleId` y unos términos, y dibujar el
   * segundo como el primero le cambiaría el pozo a alguien sin decírselo. Los términos de la
   * respuesta son siempre los de la junta ofrecida, no los pedidos.
   */
  match: CircleMatch;
  /**
   * El pozo que se pidió, cuando no es el de la junta ofrecida. `null` si coinciden.
   *
   * Va aparte en lugar de dejar que el cliente lo recuerde porque la comparación tiene que
   * hacerse contra el monto que el servidor efectivamente interpretó —`offeredPayout` lo ajusta
   * al rango y al salto vigentes—, y no contra lo que se escribió en la petición.
   */
  requestedPayout: Money | null;
  slots: AvailableSlot[];
}

type SlotsWithoutRestrictions = Omit<AvailableSlotsResult, 'slots'> & {
  slots: Omit<AvailableSlot, 'restriction'>[];
  /**
   * La visibilidad de la junta ofrecida, para resolver la regla de confianza (COPAYNI-168).
   *
   * Interna y no parte de `AvailableSlotsResult`: no viaja al cliente. La app no necesita saber
   * la clase de junta para dibujar los turnos —lo que necesita es `restriction`, que ya la tiene
   * en cuenta—, y publicar el campo sería decidir aquí una parte de la API de COPAYNI-161.
   */
  visibility: CircleVisibility;
};

/**
 * Lo que se responde cuando el cliente nombró la junta (COPAYNI-155).
 *
 * Siempre `exact`, y no por omisión: `slotsOf` rechaza con `terms_mismatch` cualquier petición
 * cuyo pozo y duración no sean los de esa junta, así que llegar hasta aquí **es** haber
 * coincidido. El margen solo interviene cuando el servidor elige la junta; alcanzarla por su
 * identificador no estira nada.
 */
const NAMED_MATCH = { match: 'exact', requestedPayout: null } as const;

/**
 * Slots del círculo que se le ofrece al usuario para ese payout y esa duración (COPAYNI-30).
 * Con `circleId` (un recomendado de Home, COPAYNI-59), los de ese círculo: si está en curso, solo
 * sus vacantes abiertas están disponibles, con el precio de la puesta al día. Cada slot dice si la
 * regla de confianza le permite tomarlo (COPAYNI-60).
 */
@Injectable()
export class GetAvailableSlotsUseCase {
  constructor(
    @Inject(JOIN_CONFIG_REPOSITORY) private readonly joinConfigs: JoinConfigRepositoryPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    /*
     * Las reglas **vigentes**, no las del arranque (COPAYNI-133). Se piden una vez por petición:
     * lo que esta pantalla hace es cotizar puestos nuevos, así que un cambio publicado tiene que
     * notarse aquí desde su vigencia.
     */
    @Inject(SLOT_PRICING_RESOLVER) private readonly pricing: SlotPricingResolverPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
    @Inject(JOIN_ELIGIBILITY) private readonly eligibility: JoinEligibilityPort,
    @Inject(MEMBER_HISTORY) private readonly history: MemberHistoryPort,
    @Inject(TRUST_SETTINGS_RESOLVER) private readonly trust: TrustSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(
    principal: Principal,
    payoutAmount: number,
    months: number,
    circleId?: string,
    currency?: string,
    /** Frecuencia pedida; la mensual si no se indica. La API la expone en COPAYNI-116. */
    cadenceId?: CadenceId,
    /**
     * Cadencias que el cliente declara soportar (COPAYNI-115). Por defecto solo la mensual, que
     * es lo que sabe dibujar la app publicada.
     */
    supported: readonly Cadence[] = [Cadence.default],
    /**
     * Para qué clase de junta se piden los turnos (COPAYNI-161). La pública si no se indica.
     *
     * Hace falta **antes** de que la junta exista porque decide dos cosas de esta respuesta. La
     * primera: una privada no se empareja, así que pedirla con `private` no devuelve los turnos
     * de la junta pública que hubiera encajado, sino los de una nueva. La segunda, y la que no
     * se ve: la regla de confianza se resuelve con esa visibilidad (COPAYNI-168). Sin el
     * argumento, la familia de cuentas nuevas que la épica existe para habilitar vería
     * `income_required` en los turnos intermedios de su propia junta, que es exactamente lo que
     * la decisión del 2026-12-12 quitó.
     */
    visibility: CircleVisibility = DEFAULT_CIRCLE_VISIBILITY,
  ): Promise<AvailableSlotsResult> {
    /*
     * La oferta **vigente**, resuelta una vez por petición y pasada hacia abajo (COPAYNI-133).
     * Se pasa como argumento en lugar de releerse en cada método privado porque esta respuesta
     * tiene que ser coherente consigo misma: la zona que decide «hoy», la estrategia que elige la
     * junta y el desfase del arranque se usan en tres sitios, y mezclar dos versiones daría una
     * pantalla donde el círculo ofrecido no corresponde a la fecha calculada.
     */
    const [joinConfig, profile, assignment, trust] = await Promise.all([
      this.joinConfigs.getForUser(principal.userId, currency),
      trustProfileOf(principal.userId, this.eligibility, this.history),
      this.assignment.current(),
      this.trust.current(),
    ]);
    const payout = offeredPayout(joinConfig, payoutAmount, months);
    // Con `circleId` la cadencia que manda es la del círculo, que `slotsOf` comprueba contra lo
    // declarado: la frecuencia pedida solo tiene sentido cuando se va a emparejar o a abrir uno.
    const result =
      circleId === undefined
        ? await this.assigned(
            principal.userId,
            payout,
            months,
            requestedCadence(cadenceId, assignment.cadences, supported),
            assignment,
            visibility,
          )
        : await this.slotsOf(circleId, principal.userId, payout, months, supported, assignment);
    // La visibilidad se queda aquí: decide la regla y no se publica (ver `SlotsWithoutRestrictions`).
    const { visibility: offeredVisibility, ...offered } = result;
    return {
      ...offered,
      slots: result.slots.map((slot) => ({
        ...slot,
        restriction: slotRestriction(slot.type, profile, trust, offeredVisibility),
      })),
    };
  }

  private async assigned(
    userId: string,
    payout: Money,
    months: number,
    cadence: Cadence,
    assignment: CircleAssignmentSettings,
    visibility: CircleVisibility,
  ): Promise<SlotsWithoutRestrictions> {
    const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
    /*
     * Una junta privada no se empareja: se cotiza siempre una nueva. No es solo que
     * `findNearestJoinable` devuelva juntas públicas; es que emparejar sería lo contrario de lo
     * que se pidió. Quien elige «solo con gente que yo invite» no quiere entrar a la junta de
     * unos desconocidos que casualmente tenía su mismo pozo, y si además estuviera en curso se
     * le cotizaría una vacante con su puesta al día.
     */
    const circle =
      assignment.strategy === 'fill_oldest' && isDiscoverable(visibility)
        ? await this.circles.findNearestJoinable({
            payout,
            months,
            cadence,
            startsAfter: today,
            userId,
            // El margen vigente (COPAYNI-155). En cero la consulta exige el pozo exacto, así que
            // esta llamada es la de antes mientras el PO no lo encienda.
            payoutToleranceBps: assignment.matchPayoutToleranceBps,
          })
        : null;
    const terms =
      circle?.terms ??
      CircleTerms.create({
        payout,
        turns: months,
        cadence,
        startsOn: nextStart(today, cadence, assignment.startOffsetMonths),
      });
    /*
     * Los términos que se cotizan son los de la **junta ofrecida**, no los pedidos: sus cuotas,
     * su fecha de arranque y sus puestos. Era así desde siempre para el pozo exacto, donde la
     * distinción no se notaba; con margen sí se nota, y es la razón de que `match` viaje al
     * cliente en lugar de dejarle deducirlo comparando montos.
     */
    const match = circle ? matchOf(payout, circle.terms.payout) : 'new';

    return {
      circleId: circle?.id ?? null,
      terms,
      match,
      requestedPayout: match === 'nearby' ? payout : null,
      /*
       * La de la junta emparejada, o la pedida si todavía no existe. `findNearestJoinable` solo
       * devuelve juntas descubribles, así que cuando hay junta esto es hoy siempre `public`; se
       * lee del agregado en lugar de escribir la constante para que siga siendo cierto el día
       * que haya una tercera visibilidad que sí se empareje.
       */
      visibility: circle?.visibility ?? visibility,
      slots: (await this.pricing.current()).quoteAll(terms).map((quote) => ({
        ...quote,
        available: !circle?.isTaken(quote.position),
      })),
    };
  }

  private async slotsOf(
    circleId: string,
    userId: string,
    payout: Money,
    months: number,
    supported: readonly Cadence[],
    assignment: CircleAssignmentSettings,
  ): Promise<SlotsWithoutRestrictions> {
    const circle = await this.circles.findById(circleId);
    /*
     * Una junta privada solo la alcanza quien ya está dentro (COPAYNI-164). Nombrarla por su
     * identificador no pasa por `joinable()`, así que esta es su propia puerta: sin ella, quien
     * tuviera el id recibía la confirmación de que existe, sus condiciones exactas, qué turnos
     * quedan libres y a qué precio.
     *
     * El error es **el mismo** que para un identificador inexistente, deliberadamente: responder
     * «no es tuya» ya confirmaría que esa junta existe.
     */
    if (!circle || !circle.isReachableBy(userId)) {
      throw new NotFoundError('No se encontró el círculo', 'CIRCLE_NOT_FOUND');
    }
    const pricing = await this.pricing.current();
    // Alcanzar un círculo por su identificador no salta la declaración de capacidad: es la otra
    // puerta por la que un cliente podría llegar a una cadencia que no sabe mostrar (COPAYNI-115).
    assertSupportedByClient(circle.terms.cadence, supported);
    if (!circle.terms.payout.equals(payout) || circle.terms.months !== months) {
      throw new ValidationError('El círculo no tiene ese payout y esa duración', {
        circleId: 'terms_mismatch',
      });
    }
    if (circle.isMember(userId)) throw new AlreadyMemberError();
    const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
    if (!circle.isRunning()) {
      // Una fecha y no un mes (COPAYNI-114): una junta semanal puede arrancar la semana que viene,
      // dentro del mes en curso, y sigue admitiendo miembros. Comparar el mes la daba por empezada
      // durante casi todo el mes, y solo la dejaba pasar cuando su arranque cruzaba al siguiente,
      // así que la respuesta dependía del día en que se preguntara. Es el mismo criterio que
      // `joinable()`, que decide si la junta se recomienda: las dos puertas tienen que coincidir.
      if (!circle.terms.startsOn.isAfter(today)) throw new CircleAlreadyStartedError();
      return {
        circleId,
        terms: circle.terms,
        ...NAMED_MATCH,
        visibility: circle.visibility,
        slots: this.regularSlots(circle, pricing),
      };
    }
    const { dueDay } = await this.cycleSettings.current();
    const open = new Map(
      openVacancies(circle, today, dueDay).map(({ position, joinMonth }) => [position, joinMonth]),
    );
    return {
      circleId,
      terms: circle.terms,
      ...NAMED_MATCH,
      visibility: circle.visibility,
      slots: pricing.quoteAll(circle.terms).map((quote) => {
        const joinMonth = open.get(quote.position);
        return joinMonth === undefined
          ? { ...quote, available: false }
          : {
              ...pricing.replacementQuote(circle.terms, quote.position, joinMonth),
              available: true,
            };
      }),
    };
  }

  /** Recibe las reglas en lugar de pedirlas: así sigue siendo una función del estado que le dan. */
  private regularSlots(circle: Circle, pricing: SlotPricing): Omit<AvailableSlot, 'restriction'>[] {
    return pricing.quoteAll(circle.terms).map((quote) => ({
      ...quote,
      available: !circle.isTaken(quote.position),
    }));
  }
}
