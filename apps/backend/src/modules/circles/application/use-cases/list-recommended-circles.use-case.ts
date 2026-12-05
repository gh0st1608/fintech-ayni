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
  CURRENCIES,
  type CurrencySettings,
} from '../../../../shared/application/ports/currencies.port';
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

/** Candidatos que se leen para filtrar; acota la consulta aunque haya muchos círculos abiertos. */
const MAX_CANDIDATES = 50;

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
    @Inject(CURRENCIES) private readonly currencies: CurrencySettings,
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
    // recorta con los mismos valores (COPAYNI-133).
    const [{ timeZone }, { limit }] = await Promise.all([
      this.assignment.current(),
      this.settings.current(),
    ]);
    const today = LocalDate.fromDate(this.clock.now(), timeZone);
    const [joinConfigs, candidates] = await Promise.all([
      Promise.all(
        this.currencies.supported.map((currency) =>
          this.joinConfigs.getForUser(principal.userId, currency),
        ),
      ),
      this.circles.listJoinable({
        startsAfter: today,
        userId: principal.userId,
        limit: MAX_CANDIDATES,
      }),
    ]);
    const [pricing, { dueDay }] = await Promise.all([
      this.pricing.current(),
      this.cycleSettings.current(),
    ]);
    return candidates
      .map((circle) => ({ circle, vacancies: this.vacanciesOf(circle, today, dueDay) }))
      .filter(
        ({ circle: { terms }, vacancies }) =>
          (vacancies === null || vacancies.length > 0) &&
          supported.some((cadence) => cadence.equals(terms.cadence)) &&
          this.offers(joinConfigs, terms),
      )
      .slice(0, limit)
      .map(({ circle, vacancies }) => ({
        circleId: circle.id,
        terms: circle.terms,
        adminFee: pricing.quote(circle.terms, 1).adminFee,
        availableSlots: vacancies?.length ?? circle.availablePositions().length,
        vacancies: vacancies ?? [],
      }));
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
