import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { CircleCycle, type PeriodClose } from '../../domain/entities/circle-cycle';
import { type SlotPricing, quoteOf } from '../../domain/services/slot-pricing';
import { TurnSchedule } from '../../domain/services/turn-schedule';
import {
  newPositions,
  reducedTerms,
  resolveStart,
  type StartApproval,
} from '../../domain/services/start-approval';
import {
  CIRCLE_CYCLE_REPOSITORY,
  type CircleCycleRepositoryPort,
  type StoredCycle,
} from '../ports/circle-cycle-repository.port';
import {
  CONTRIBUTIONS,
  type ContributionsPort,
  DISBURSEMENTS,
  type DisbursementsPort,
} from '../ports/cycle-payments.port';
import { CYCLE_RUNS, type CycleRunFailure, type CycleRunsPort } from '../ports/cycle-runs.port';
import { CircleTerms } from '../../domain/value-objects/circle-terms';
import {
  type AgreementTerms,
  MEMBERSHIP_AGREEMENTS,
  type MembershipAgreementsPort,
} from '../ports/membership-agreements.port';
import { agreementTermsFor } from './agreement-terms';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import { type CircleCycleSettings, delinquencyFor } from './cycle-settings';
import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '../../../parameters/application/slot-pricing-resolver';

export { type CircleCycleSettings } from './cycle-settings';

export interface AdvanceCyclesResult {
  advanced: number;
  /** Otra ejecución los tenía bloqueados. */
  locked: number;
  failed: number;
}

/** Un contrato y un pagaré que hay que volver a emitir tras arrancar reducida (COPAYNI-130). */
interface ReissuePlan {
  userId: string;
  circleId: string;
  position: number;
  terms: AgreementTerms;
}

/**
 * Tarea diaria del ciclo mensual (COPAYNI-56). Para cada círculo pendiente, con el círculo
 * bloqueado:
 * - Lo empieza cuando llega su mes de inicio, abriendo las cuotas del primer mes. Si faltan
 *   miembros no empieza: propone reducirlo y espera la aprobación de sus miembros (COPAYNI-62).
 * - Resuelve las propuestas: empieza reducido, propone de nuevo sin los que salieron o cancela.
 * - Abre la cuota del mes de quien tomó una vacante después de abrirse el mes (COPAYNI-59).
 * - Expulsa a quien no pagó al terminar la gracia (COPAYNI-57), antes de reintentar el cobro: un
 *   pago que llega después de la gracia no evita la expulsión.
 * - Cobra las cuotas vencidas: las que no se pueden cobrar quedan `overdue` y se reintentan
 *   al día siguiente, durante la gracia.
 * - Con todas las cuotas del mes pagadas o incobrables, paga el payout a quien tiene el turno y
 *   abre el mes siguiente, o termina el círculo. Si la tarea no corrió varios días, se pone al día.
 *
 * Es idempotente: el estado se guarda con cada círculo y los puertos de pago son idempotentes,
 * así que volver a ejecutarla el mismo día no duplica cobros ni payouts. Un círculo que falla
 * no detiene a los demás.
 */
@Injectable()
export class AdvanceCircleCyclesUseCase {
  private readonly logger = new Logger('CircleCycle');

  constructor(
    @Inject(CIRCLE_CYCLE_REPOSITORY) private readonly cycles: CircleCycleRepositoryPort,
    @Inject(SLOT_PRICING_RESOLVER) private readonly pricing: SlotPricingResolverPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
    @Inject(CONTRIBUTIONS) private readonly contributions: ContributionsPort,
    @Inject(DISBURSEMENTS) private readonly disbursements: DisbursementsPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
    // Opcional: sin registro, la ejecución solo queda en los logs.
    @Optional() @Inject(CYCLE_RUNS) private readonly runs?: CycleRunsPort,
    // Opcional por la misma razón: una junta que arranca reducida re-emite sus documentos
    // (COPAYNI-130), y las pruebas que no miran acuerdos no tienen que montar el puerto.
    @Optional()
    @Inject(MEMBERSHIP_AGREEMENTS)
    private readonly agreements?: MembershipAgreementsPort,
  ) {}

  async execute(): Promise<AdvanceCyclesResult> {
    const startedAt = this.clock.now();
    /*
     * Una sola resolución para toda la corrida (COPAYNI-133, grupo B). Pedirla una vez y pasarla
     * hacia abajo, y no por junta, es lo que mantiene el coste de la corrida independiente del
     * número de juntas; y, sobre todo, una corrida entera avanza con los mismos valores aunque
     * alguien publique una versión mientras está en marcha.
     */
    const settings = await this.cycleSettings.current();
    const today = LocalDate.fromDate(startedAt, settings.timeZone);
    const result: AdvanceCyclesResult = { advanced: 0, locked: 0, failed: 0 };
    const failures: CycleRunFailure[] = [];
    for (const circleId of await this.cycles.listToAdvance(today.period)) {
      try {
        // Los documentos se re-emiten **después** del commit de la junta (COPAYNI-130): si el
        // arranque reducido no llegara a guardarse, nadie debe quedar con un pagaré nuevo de una
        // junta que no arrancó. El revés —la junta arranca y la re-emisión falla— se arregla
        // solo: `reissueAgreements` lo registra y la corrida siguiente lo vuelve a intentar,
        // porque sustituir es idempotente por el estado del acuerdo vigente.
        const reissues: ReissuePlan[] = [];
        const advanced = await this.cycles.withLock(circleId, (stored) =>
          this.advance(stored, today, settings, reissues),
        );
        if (advanced) await this.reissueAgreements(reissues);
        result[advanced ? 'advanced' : 'locked'] += 1;
      } catch (error) {
        result.failed += 1;
        const reason = error instanceof Error ? error.message : String(error);
        failures.push({ circleId, reason: reason.slice(0, 300) });
        this.logger.error({ event: 'circles.cycle.failed', circleId, reason });
      }
    }
    await this.record({ startedAt, businessDate: today, result, failures });
    return result;
  }

  /** Guarda el resumen para el back-office. Si falla, la ejecución igual terminó: solo se avisa. */
  private async record(props: {
    startedAt: Date;
    businessDate: LocalDate;
    result: AdvanceCyclesResult;
    failures: CycleRunFailure[];
  }): Promise<void> {
    if (!this.runs) return;
    try {
      await this.runs.record({
        businessDate: props.businessDate.toString(),
        startedAt: props.startedAt,
        finishedAt: this.clock.now(),
        ...props.result,
        failures: props.failures,
      });
    } catch (error) {
      this.logger.error({
        event: 'circles.cycle.run_record_failed',
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private propose(
    cycle: CircleCycle,
    members: number,
    today: LocalDate,
    settings: CircleCycleSettings,
    leaving: readonly string[] = [],
  ): void {
    const terms = reducedTerms(cycle.terms, members);
    if (!terms) {
      cycle.cancel();
      this.logger.warn({ event: 'circles.cycle.cancelled', circleId: cycle.circleId });
      return;
    }
    const respondBy = today.addDays(settings.startApprovalDays);
    cycle.proposeStart(terms, respondBy, leaving);
    // Sin notificaciones todavía (pending-scope D6): el aviso es la propuesta en la app.
    this.logger.log({
      event: 'circles.cycle.start_proposed',
      circleId: cycle.circleId,
      months: terms.months,
      payout: terms.payout.amount,
      respondBy: respondBy.toString(),
    });
  }

  /** Devuelve si el círculo empezó. */
  private resolveApproval(
    cycle: CircleCycle,
    approval: StartApproval,
    today: LocalDate,
    pricing: SlotPricing,
    settings: CircleCycleSettings,
    reissues: ReissuePlan[] = [],
  ): boolean {
    const { circleId } = cycle;
    const memberIds = cycle.members.map(({ userId }) => userId);
    const outcome = resolveStart(approval, memberIds, today);
    if (outcome.status === 'wait') return false;
    if (outcome.status === 'cancel') {
      cycle.cancel();
      this.logger.warn({ event: 'circles.cycle.cancelled', circleId });
      return false;
    }
    if (outcome.status === 'reopen') {
      const leaving = memberIds.filter((userId) => !outcome.staying.includes(userId));
      this.propose(cycle, outcome.staying.length, today, settings, leaving);
      return false;
    }
    this.startReduced(cycle, approval, today, pricing, settings, reissues);
    this.logger.log({ event: 'circles.cycle.started', circleId, members: memberIds.length });
    return true;
  }

  /**
   * Si el primer vencimiento ya pasó, el círculo arranca un turno después: nadie paga atrasado.
   *
   * El retraso se mide contra el vencimiento real del primer turno, que da el cronograma
   * (COPAYNI-126): en cadencia mensual es el día de cobro del mes, como siempre, y en una semanal
   * es el día en que arranca. Antes se medía contra el día de cobro del mes, que fuera de la
   * cadencia mensual no corresponde a ningún turno.
   */
  private startReduced(
    cycle: CircleCycle,
    approval: StartApproval,
    today: LocalDate,
    /** Las reglas vigentes: arrancar reducida **recotiza** (decisión del PO del 2026-12-03). */
    pricing: SlotPricing,
    settings: CircleCycleSettings,
    reissues: ReissuePlan[] = [],
  ): void {
    const { cadence, turns, payout } = approval.terms;
    // Una fecha de arranque que ya pasó no vale: la junta arranca desde el presente. En cadencia
    // mensual, desde el día 1 del mes en curso, que es el día en que arrancan los mensuales.
    const floor = cadence.isMonthly() ? LocalDate.of(today.period, 1) : today;
    const startsOn = approval.terms.startsOn.isBefore(floor) ? floor : approval.terms.startsOn;
    const firstDue = TurnSchedule.forCollection({
      startsOn,
      cadence,
      turns,
      dueDay: settings.dueDay,
    }).dueOn(1);
    const terms = CircleTerms.create({
      payout,
      turns,
      cadence,
      startsOn: firstDue.isBefore(today) ? cadence.advance(startsOn, 1) : startsOn,
    });
    const positions = newPositions(cycle.members);
    const members = cycle.members.map((member) => {
      const position = positions.get(member.userId)!;
      return { ...member, position, quote: pricing.quote(terms, position) };
    });
    cycle.startReduced(terms, members, randomUUID);
    // Reducir cambia el pozo, los turnos, el turno de cada uno y las fechas de vencimiento, y con
    // la política congelada de hoy también la gracia y la mora: todo lo que el documento firmado
    // declara. Así que hay que re-papelar (decisión del PO del 2026-12-03, COPAYNI-130).
    for (const member of members) {
      reissues.push({
        userId: member.userId,
        circleId: cycle.circleId,
        position: member.position,
        terms: agreementTermsFor({
          terms,
          position: member.position,
          quote: member.quote,
          dueDay: settings.dueDay,
          delinquency: cycle.delinquencyPolicy,
        }),
      });
    }
  }

  /**
   * Re-emite los documentos de una junta que arrancó reducida. Un fallo no deshace el arranque:
   * se registra y la corrida siguiente lo reintenta, porque sustituir el acuerdo vigente es
   * idempotente —si ya se sustituyó, no queda ninguno sin sustituir que sustituir—.
   */
  private async reissueAgreements(reissues: readonly ReissuePlan[]): Promise<void> {
    for (const plan of reissues) {
      try {
        const reissued = await this.agreements?.reissueFor(plan);
        this.logger.log({
          event: 'circles.cycle.agreement_reissued',
          circleId: plan.circleId,
          userId: plan.userId,
          position: plan.position,
          reissued: reissued ?? false,
        });
      } catch (error) {
        this.logger.error({
          event: 'circles.cycle.agreement_reissue_failed',
          circleId: plan.circleId,
          userId: plan.userId,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private async advance(
    stored: StoredCycle,
    today: LocalDate,
    settings: CircleCycleSettings,
    reissues: ReissuePlan[] = [],
  ): Promise<CircleCycle> {
    const { circleId, terms } = stored;
    const cycle = CircleCycle.restore({
      ...stored,
      dueDay: settings.dueDay,
      // La política de la junta si ya la tiene congelada (COPAYNI-130); si no, la vigente, que es
      // la que esa junta venía usando. El `save` la fija en la primera corrida.
      delinquency: stored.delinquency ?? delinquencyFor(settings, terms.cadence),
      fund: { balance: stored.fundBalance, feeShareBps: settings.fundFeeShareBps },
      members: stored.members.map(({ userId, position, price, deductPayIn }) => ({
        userId,
        position,
        quote: quoteOf(terms, position, price),
        deductPayInFromPayout: deductPayIn ?? false,
      })),
    });
    if (cycle.state === 'approving') {
      // Las reglas **vigentes**, y solo aquí: arrancar reducida recotiza (COPAYNI-130), que es lo
      // único de esta corrida que cotiza algo nuevo. El resto lee precios congelados y no las pide.
      const pricing = await this.pricing.current();
      if (!this.resolveApproval(cycle, stored.approval!, today, pricing, settings, reissues))
        return cycle;
    }
    if (cycle.isStartDue(today)) {
      const missing = cycle.missingMembers();
      if (missing > 0) {
        // Pending-scope R2: el fondo no cubre turnos sin llenar; se reduce con aprobación.
        this.logger.warn({
          event: 'circles.cycle.start_approval_required',
          circleId,
          members: cycle.members.length,
          missing,
        });
        this.propose(cycle, cycle.members.length, today, settings);
        return cycle;
      }
      cycle.start(randomUUID);
      this.logger.log({ event: 'circles.cycle.started', circleId, members: cycle.members.length });
    }

    for (const { userId, position } of cycle.admitReplacements(randomUUID)) {
      this.logger.log({ event: 'circles.cycle.replacement_admitted', circleId, userId, position });
    }

    while (cycle.state === 'contributing') {
      for (const { id } of cycle.defaultedInstallments(today)) {
        const expulsion = cycle.expel(id, today);
        // Su cuota la cubre el fondo (COPAYNI-58) y, si no cobró, su turno se ofrece (COPAYNI-59).
        this.logger.warn({
          event: 'circles.cycle.member_expelled',
          circleId,
          userId: expulsion.userId,
          period: expulsion.period.toString(),
          overdue: expulsion.overdue.amount,
          lateFee: expulsion.lateFee.amount,
          refund: expulsion.refund?.amount ?? null,
          currency: expulsion.overdue.currency,
        });
      }
      for (const installment of cycle.dueInstallments(today)) {
        const outcome = await this.contributions.collect({ ...installment, circleId });
        cycle.recordCollection(installment.id, outcome);
        this.logger.log({
          event:
            outcome === 'paid'
              ? 'circles.cycle.installment_paid'
              : 'circles.cycle.installment_overdue',
          circleId,
          userId: installment.userId,
          period: installment.period.toString(),
        });
      }
      if (!cycle.isPeriodSettled(today)) break;

      // Los eventos siguen nombrando el mes, que es el contrato que ya consume el back-office.
      // Nombrar el turno en los logs es un cambio de ese contrato y va por su cuenta.
      const period = cycle.currentPeriod!.toString();
      const disbursement = cycle.closePeriod(today, randomUUID);
      if (disbursement) {
        await this.disbursements.disburse({ ...disbursement, circleId });
        this.logger.log({
          event: 'circles.cycle.payout_disbursed',
          circleId,
          userId: disbursement.userId,
          period,
        });
      } else {
        // Turno del expulsado sin reemplazo (R17): el pozo vuelve al fondo (COPAYNI-58).
        this.logger.warn({ event: 'circles.cycle.payout_unassigned', circleId, period });
      }
      this.logClose(circleId, cycle.periodCloses.at(-1)!);
      if (cycle.isFinished()) {
        for (const refund of cycle.refunds) {
          await this.disbursements.refund({ ...refund, circleId });
          this.logger.log({
            event: 'circles.cycle.refund_paid',
            circleId,
            userId: refund.userId,
            amount: refund.amount.amount,
          });
        }
        this.logger.log({ event: 'circles.cycle.finished', circleId });
      }
    }
    return cycle;
  }

  /** Auditoría de lo que hizo el fondo al cerrar el mes. */
  private logClose(circleId: string, close: PeriodClose): void {
    const period = close.period.toString();
    if (close.coverage.isPositive()) {
      this.logger.log({
        event: 'circles.fund.covered',
        circleId,
        period,
        amount: close.coverage.amount,
      });
    }
    if (close.shortfall.isPositive()) {
      // Pending-scope §3.1, regla 7: se avisa a quien cobra y el fondo le debe la diferencia.
      this.logger.warn({
        event: 'circles.cycle.payout_reduced',
        circleId,
        period,
        shortfall: close.shortfall.amount,
      });
    }
    if (close.returned.isPositive()) {
      this.logger.log({
        event: 'circles.fund.pot_returned',
        circleId,
        period,
        amount: close.returned.amount,
      });
    }
  }
}
