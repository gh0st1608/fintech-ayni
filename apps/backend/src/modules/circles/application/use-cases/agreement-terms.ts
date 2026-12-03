import { type DelinquencyPolicy } from '../../domain/entities/circle-cycle';
import { type SlotQuote } from '../../domain/services/slot-pricing';
import { TurnSchedule } from '../../domain/services/turn-schedule';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { type AgreementTerms } from '../ports/membership-agreements.port';

/**
 * Los datos con los que se redactan el contrato y el pagaré de un turno (COPAYNI-89 y 119).
 *
 * Está aquí, y no dentro de la unión, porque hay **dos** momentos en que se emiten: al unirse y al
 * arrancar una junta reducida (COPAYNI-130, decisión del PO del 2026-12-03). Si cada uno armara
 * los datos por su cuenta, el documento re-emitido podría describir la obligación de otra manera
 * que el original, que es exactamente el problema que la re-emisión viene a resolver.
 *
 * `delinquency` es la política que se le va a aplicar: la vigente al unirse, y la que la junta
 * congela al arrancar reducida. El documento tiene que declarar la que rige, no otra.
 */
export function agreementTermsFor(props: {
  terms: CircleTerms;
  position: number;
  quote: SlotQuote;
  dueDay: number;
  delinquency: DelinquencyPolicy;
}): AgreementTerms {
  const { terms, position, quote, dueDay, delinquency } = props;
  const schedule = TurnSchedule.forCollection({
    startsOn: terms.startsOn,
    cadence: terms.cadence,
    turns: terms.turns,
    dueDay,
  });
  return {
    payout: terms.payout,
    months: terms.months,
    position,
    baseInstallment: terms.baseInstallment,
    totalPaid: quote.totalPaid,
    retention: quote.retention,
    startsOn: terms.startsOnPeriod.toString(),
    payoutPeriod: quote.payoutPeriod.toString(),
    // El documento describe la obligación con fechas reales, no con meses (COPAYNI-119).
    cadence: terms.cadence.id,
    turns: terms.turns,
    unit: terms.cadence.turnLabel().toLowerCase(),
    startsOnDate: terms.startsOn.toString(),
    endsOnDate: terms.endsOnDate.toString(),
    payoutOn: terms.payoutDateOf(position).toString(),
    netPayout: quote.netPayout,
    dueDates: schedule.all().map(({ turn, dueOn }) => ({ turn, dueOn: dueOn.toString() })),
    graceDays: delinquency.graceDays,
    lateFeeBps: delinquency.lateFeeBps,
  };
}
