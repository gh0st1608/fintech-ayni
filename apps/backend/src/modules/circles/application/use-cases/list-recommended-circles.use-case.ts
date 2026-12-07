import { Inject, Injectable } from '@nestjs/common';

import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
  RECOMMENDATIONS_RESOLVER,
  type RecommendationsResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import {
  CURRENCIES_RESOLVER,
  type CurrenciesResolverPort,
} from '../../../parameters/application/currencies-resolver';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Money } from '../../../../shared/domain/value-objects/money';
import { Period } from '../../../../shared/domain/value-objects/period';
import { type Circle } from '../../domain/entities/circle';
import { type JoinConfig } from '../../domain/entities/join-config';
import { installmentOptions } from '../../domain/services/installment-options';
import { openVacancies } from '../../domain/services/vacancy';
import { Cadence } from '../../domain/value-objects/cadence';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { CIRCLE_REPOSITORY, type CircleRepositoryPort } from '../ports/circle-repository.port';
import {
  JOIN_CONFIG_REPOSITORY,
  type JoinConfigRepositoryPort,
} from '../ports/join-config-repository.port';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '../../../parameters/application/slot-pricing-resolver';

export interface RecommendationSettings {
  /** Máximo de círculos recomendados (`RECOMMENDED_CIRCLES_LIMIT`). */
  readonly limit: number;
}

/**
 * Filas que se piden por página. Los filtros de condiciones corren después, en memoria, así que
 * una página puede quedarse entera por el camino: por eso se recorre en páginas en lugar de leer
 * una ventana única (COPAYNI-147).
 */
const PAGE_SIZE = 50;

/**
 * Tope duro de filas leídas en una petición, cualquiera sea el número de juntas abiertas.
 *
 * Sigue habiendo un tope —una recomendación no puede recorrer una tabla entera—, pero ya no
 * decide **qué se ve**: decide cuánto se busca antes de rendirse. Con 10 recomendaciones y este
 * tope, hace falta que 500 juntas consecutivas sean incompatibles para volver vacío, y en ese
 * escenario el problema es la oferta, no la consulta.
 */
const MAX_ROWS_READ = 500;

export interface RecommendedCircle {
  circleId: string;
  terms: CircleTerms;
  /** Las Admin Fees no dependen del slot: son un porcentaje del payout (R4). */
  adminFee: Money;
  availableSlots: number;
  /** Turnos vacantes de un círculo en curso (COPAYNI-59), con su mes de cobro. */
  vacancies: { position: number; payoutPeriod: Period }[];
}

/**
 * Círculos recomendados (COPAYNI-25), con un criterio provisional coherente con la asignación
 * `fill_oldest` (pending-scope R2):
 * - Admiten al usuario: no empezaron, no están llenos y el usuario no es miembro. También los
 *   en curso con una vacante que todavía se puede tomar (COPAYNI-59, R17).
 * - El usuario puede elegir sus condiciones hoy: payout permitido y duración ofrecida.
 * - Del más antiguo al más nuevo: completarlos hace que empiecen antes.
 * "Join now" entra al flujo de unión con ese payout; `slots` ofrece el mismo círculo mientras
 * siga siendo el más antiguo con esas condiciones.
 *
 * Se recorre en páginas y no en una ventana única (COPAYNI-147). El orden sigue siendo por
 * antigüedad —que es lo coherente con `fill_oldest`— pero por eso mismo una ventana fija se
 * envenenaba sola: las juntas abiertas más antiguas son, por definición, las que todavía no han
 * logrado llenarse, así que la ventana se llenaba con las que nadie quiso, los filtros las
 * descartaban todas y la recomendación volvía vacía aunque hubiera juntas nuevas y compatibles.
 */
@Injectable()
export class ListRecommendedCirclesUseCase {
  constructor(
    @Inject(JOIN_CONFIG_REPOSITORY) private readonly joinConfigs: JoinConfigRepositoryPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(SLOT_PRICING_RESOLVER) private readonly pricing: SlotPricingResolverPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
    @Inject(RECOMMENDATIONS_RESOLVER) private readonly settings: RecommendationsResolverPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
    @Inject(CURRENCIES_RESOLVER) private readonly currencies: CurrenciesResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  /**
   * `supported`: las cadencias que el cliente declara (COPAYNI-115). Por defecto solo la mensual,
   * que es lo que sabe dibujar la app publicada: una recomendación que no se puede mostrar bien
   * es peor que no recomendar nada.
   */
  async execute(
    principal: Principal,
    supported: readonly Cadence[] = [Cadence.default],
  ): Promise<RecommendedCircle[]> {
    // La oferta **vigente**: una resolución por petición, y la lista entera se filtra y se
    // recorta con los mismos valores (COPAYNI-133). Se resuelve todo antes de leer la primera
    // página: las páginas de una misma petición tienen que juzgarse con los mismos valores.
    const [{ timeZone }, { limit }, pricing, { dueDay }, { supported: currencies }] =
      await Promise.all([
        this.assignment.current(),
        this.settings.current(),
        this.pricing.current(),
        this.cycleSettings.current(),
        this.currencies.current(),
      ]);
    const today = LocalDate.fromDate(this.clock.now(), timeZone);
    const joinConfigs = await Promise.all(
      currencies.map((currency) => this.joinConfigs.getForUser(principal.userId, currency)),
    );

    const recommended: RecommendedCircle[] = [];
    for (let read = 0; read < MAX_ROWS_READ && recommended.length < limit; read += PAGE_SIZE) {
      const size = Math.min(PAGE_SIZE, MAX_ROWS_READ - read);
      const page = await this.circles.listJoinable({
        startsAfter: today,
        userId: principal.userId,
        limit: size,
        offset: read,
        cadences: supported.map(({ id }) => id),
      });
      for (const circle of page) {
        if (recommended.length === limit) break;
        const vacancies = this.vacanciesOf(circle, today, dueDay);
        // La cadencia se repite aquí a propósito: en SQL es una ayuda para no gastar la ventana,
        // pero la garantía vive en memoria, donde está la regla completa y donde la cumple
        // cualquier implementación del puerto.
        if (
          (vacancies !== null && vacancies.length === 0) ||
          !supported.some((cadence) => cadence.equals(circle.terms.cadence)) ||
          !this.offers(joinConfigs, circle.terms)
        ) {
          continue;
        }
        recommended.push({
          circleId: circle.id,
          terms: circle.terms,
          adminFee: pricing.quote(circle.terms, 1).adminFee,
          availableSlots: vacancies?.length ?? circle.availablePositions().length,
          vacancies: vacancies ?? [],
        });
      }
      // Una página incompleta es el final de la tabla: seguir pidiendo solo gastaría consultas.
      if (page.length < size) break;
    }
    return recommended;
  }

  /** Si el usuario puede elegir hoy esas condiciones, con la configuración de su moneda. */
  private offers(joinConfigs: readonly JoinConfig[], terms: CircleTerms): boolean {
    const joinConfig = joinConfigs.find(({ currency }) => currency === terms.currency);
    return (
      joinConfig !== undefined &&
      joinConfig.allowsPayout(terms.payout) &&
      installmentOptions(terms.payout, joinConfig.turnOptions).some(
        (option) => option.turns === terms.turns,
      )
    );
  }

  /**
   * Las vacantes que hoy se pueden tomar; `null` si el círculo no empezó. Recibe el día de cobro
   * en lugar de pedirlo: así sigue siendo una función del estado que le dan (COPAYNI-133).
   */
  private vacanciesOf(
    circle: Circle,
    today: LocalDate,
    dueDay: number,
  ): RecommendedCircle['vacancies'] | null {
    if (!circle.isRunning()) return null;
    return openVacancies(circle, today, dueDay).map(({ position }) => ({
      position,
      payoutPeriod: circle.terms.payoutPeriodOf(position),
    }));
  }
}
