import { Inject, Injectable } from '@nestjs/common';

import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import {
  CURRENCIES_RESOLVER,
  type CurrenciesResolverPort,
} from '../../../parameters/application/currencies-resolver';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Money } from '../../../../shared/domain/value-objects/money';
import {
  type MonthlyPayIn,
  monthOverLimit,
  payInByMonth,
  totalPayInByMonth,
} from '../../domain/services/monthly-pay-in';
import {
  byMissingMembers,
  type CircleAlternative,
  isAlternativeTo,
} from '../../domain/services/circle-alternatives';
import { requestedCadence } from '../../domain/services/client-capability';
import { Cadence, type CadenceId } from '../../domain/value-objects/cadence';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { CIRCLE_REPOSITORY, type CircleRepositoryPort } from '../ports/circle-repository.port';
import { JOIN_ELIGIBILITY, type JoinEligibilityPort } from '../ports/join-eligibility.port';
import {
  JOIN_CONFIG_REPOSITORY,
  type JoinConfigRepositoryPort,
} from '../ports/join-config-repository.port';
import { applicantIn } from '../../domain/services/join-eligibility';
import { collectionSchedule, committedPayInOf } from './monthly-commitment';
import { offeredPayout } from './offered-payout';

export { type CircleAlternative };

/**
 * Filas que se piden por página, y tope duro de filas leídas.
 *
 * Los mismos que las recomendaciones (COPAYNI-147) y por el mismo motivo: el filtro de
 * condiciones corre en memoria, así que una página puede quedarse entera por el camino, y el tope
 * decide cuánto se busca antes de rendirse, no qué se ve.
 */
const PAGE_SIZE = 50;
const MAX_ROWS_READ = 500;

/**
 * Cuántas alternativas se devuelven como mucho.
 *
 * Constante y no parámetro vigente a propósito: no es una palanca de riesgo ni de negocio —no
 * cambia quién entra ni a qué precio—, es cuántas tarjetas caben en una pantalla que todavía no
 * está diseñada. El día que el diseño diga otra cifra, es esta línea.
 */
const MAX_ALTERNATIVES = 5;

/**
 * Juntas abiertas del mismo monto en **otra duración**, para quien pidió una combinación que no
 * existe (COPAYNI-155).
 *
 * El problema que resuelve: con las cinco duraciones y las tres cadencias hay 81 cestas, y con
 * cien usuarios eso da poco más de una persona por cesta cuando una junta necesita entre cuatro y
 * doce. Limitar cuántas juntas se abren no junta gente; lo único que produce juntas que arrancan
 * es concentrar la demanda en las que ya existen.
 *
 * Va en su propio endpoint y no dentro de los turnos a propósito. Los turnos se piden en cada
 * paso del flujo y son baratos; esto lee páginas de juntas y el compromiso mensual de la persona,
 * y solo hace falta cuando los turnos ya respondieron `match: "new"`. Pedirlo siempre encarecería
 * el camino de quien sí encontró su junta, que es la mayoría.
 */
@Injectable()
export class ListCircleAlternativesUseCase {
  constructor(
    @Inject(JOIN_CONFIG_REPOSITORY) private readonly joinConfigs: JoinConfigRepositoryPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
    @Inject(CURRENCIES_RESOLVER) private readonly currencies: CurrenciesResolverPort,
    @Inject(JOIN_ELIGIBILITY) private readonly eligibility: JoinEligibilityPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(
    principal: Principal,
    payoutAmount: number,
    months: number,
    currency?: string,
    cadenceId?: CadenceId,
    /** Cadencias que el cliente declara soportar (COPAYNI-115). */
    supported: readonly Cadence[] = [Cadence.default],
  ): Promise<CircleAlternative[]> {
    // Todo lo vigente antes de leer la primera página: las candidatas de una misma petición
    // tienen que juzgarse con los mismos valores (COPAYNI-133).
    const [assignment, { dueDay }, currencies, joinConfig, applicant] = await Promise.all([
      this.assignment.current(),
      this.cycleSettings.current(),
      this.currencies.current(),
      this.joinConfigs.getForUser(principal.userId, currency),
      this.eligibility.applicantFor(principal.userId),
    ]);
    const cadence = requestedCadence(cadenceId, assignment.cadences, supported);
    const payout = offeredPayout(joinConfig, payoutAmount, months);
    const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
    const requested = { payout, turns: months, cadenceId: cadence.id };
    /*
     * El compromiso que ya tiene, resuelto **una vez**: lo que cambia de una alternativa a otra
     * son sus cuotas, no las juntas en las que ya está. El límite se compara en la moneda del
     * pozo pedido, que es la de todas las candidatas.
     */
    const limit = applicantIn(applicant, payout.currency, currencies.rates).monthlyPayInLimit;
    const committed = await committedPayInOf({
      userId: principal.userId,
      currency: payout.currency,
      dueDay,
      circles: this.circles,
      currencies,
    });

    const found: CircleAlternative[] = [];
    for (let read = 0; read < MAX_ROWS_READ; read += PAGE_SIZE) {
      const size = Math.min(PAGE_SIZE, MAX_ROWS_READ - read);
      const page = await this.circles.listJoinable({
        startsAfter: today,
        userId: principal.userId,
        limit: size,
        offset: read,
        // Una ayuda para no gastar la ventana; la garantía la pone `isAlternativeTo`.
        cadences: [cadence.id],
      });
      for (const circle of page) {
        const { terms } = circle;
        if (!isAlternativeTo(requested, terms, joinConfig.turnOptions)) continue;
        const installments = terms.payout.allocate(terms.turns);
        if (limit && this.overLimit(installments, committed, terms, dueDay, limit)) continue;
        found.push({
          circleId: circle.id,
          terms,
          missingMembers: terms.turns - circle.memberships.length,
          installment: installments[0]!,
        });
      }
      // Una página incompleta es el final de la tabla: seguir pidiendo solo gastaría consultas.
      if (page.length < size) break;
    }
    /*
     * Se ordena sobre **todas** las candidatas encontradas y se recorta después. Recortar al
     * llenar el cupo, como hacen las recomendaciones, daría las cinco primeras por antigüedad y
     * no las cinco a las que menos les falta, que es justo el criterio de esta historia.
     */
    return found.sort(byMissingMembers).slice(0, MAX_ALTERNATIVES);
  }

  /**
   * Si entrar en esa junta pasaría el límite mensual (COPAYNI-110).
   *
   * Se mide con la **cuota base** de la junta, que es la que la tarjeta muestra: el criterio del
   * ticket es no ofrecer una alternativa cuya cuota no cabe. Los fees y descuentos de un turno
   * concreto siguen comprobándose al confirmar, donde el rechazo ya nombra el mes y el exceso; lo
   * que se ofrece aquí es la junta, y el turno se elige después.
   *
   * Lo que esto arregla: hoy una alternativa puede mostrarse y rechazarse luego con
   * `MONTHLY_LIMIT_EXCEEDED`, que es peor que no ofrecerla.
   */
  private overLimit(
    installments: readonly Money[],
    committed: readonly MonthlyPayIn[],
    terms: CircleTerms,
    dueDay: number,
    limit: Money,
  ): boolean {
    const payIn = totalPayInByMonth([
      payInByMonth(installments, collectionSchedule(terms, dueDay)),
      committed,
    ]);
    return monthOverLimit(payIn, limit) !== null;
  }
}
