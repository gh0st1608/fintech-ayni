import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { Money } from '../../../../shared/domain/value-objects/money';
import { type Cadence } from '../value-objects/cadence';
import { TurnSchedule } from './turn-schedule';

/**
 * De qué se compone la deuda de un expulsado (COPAYNI-142).
 *
 * ## Por qué hay que derivarla y no se puede leer
 *
 * `circle_expulsions` guarda la deuda como **un solo número**, `overdue_amount`. Las cuotas que la
 * componen no existen como filas: al expulsar, `CircleCycle.expel()` deja de abrir cuotas, así que
 * los turnos que el miembro todavía debía nunca llegaron a `circle_installments`. Pedir el detalle
 * es, por fuerza, recomponerlo.
 *
 * Se recompone sin inventar nada porque los tres insumos están congelados: el precio del slot en
 * `circle_memberships.price` (COPAYNI-55) es el mismo que usó la expulsión —el ciclo lo hidrata de
 * esa columna—, y el arranque, la cadencia y los turnos están en la junta. El cronograma lo pone
 * `TurnSchedule`, que es el único sitio con aritmética de calendario (COPAYNI-100), de modo que la
 * cuota se identifica por su turno y su día y no por su mes: en semanal y quincenal el mes mezcla
 * varias cuotas (COPAYNI-118).
 *
 * ## Qué entra en la deuda, que no es siempre lo mismo
 *
 * R20 dice que la deuda incluye todas las cuotas restantes, y eso vale para **quien ya cobró el
 * pozo**: debe los turnos que le quedaban, menos la retención que se fue al fondo (COPAYNI-60). A
 * quien fue expulsado **antes de su turno** se le debe lo contrario: su deuda es la única cuota
 * impaga, y lo pagado se le devuelve menos la penalidad al cerrar la junta. Por eso un desglose
 * puede traer siete cuotas futuras y otro ninguna, y ambos están bien.
 *
 * ## Vencidas y futuras se separan por la fecha de la expulsión
 *
 * No por hoy. La deuda quedó fijada el día de la expulsión y el reparto entre lo que ya había
 * vencido y lo que aún no tiene que quedar quieto: con el reparto medido contra hoy, los
 * subtotales se moverían solos con el calendario y operaciones vería crecer «lo vencido» sin que
 * nadie cobre nada ni se genere un cargo nuevo. El cargo por mora, de hecho, es uno solo: el de la
 * cuota que causó la expulsión, porque sobre las que nunca vencieron no se devengó ninguno.
 */
export interface DebtInstallment {
  readonly turn: number;
  /** «Mes 4 · 2027-03-01», en la unidad de la cadencia (`TurnSchedule.labelOf`). */
  readonly label: string;
  /** `YYYY-MM-DD`. */
  readonly dueOn: string;
  readonly amount: Money;
  /** Solo la cuota que causó la expulsión devengó cargo; en las demás es `null`. */
  readonly lateFee: Money | null;
}

export interface DebtBreakdown {
  /** Cuotas ya vencidas el día de la expulsión. Al menos una: la que la causó. */
  readonly overdue: DebtInstallment[];
  /** Cuotas que aún no vencían. Vacío para quien fue expulsado antes de su turno. */
  readonly upcoming: DebtInstallment[];
  readonly overdueSubtotal: Money;
  readonly upcomingSubtotal: Money;
  /** Capital, sin el cargo: `overdueSubtotal + upcomingSubtotal - retention`. */
  readonly principal: Money;
  /** Cargo por mora, aparte del capital: son dos conceptos y se negocian distinto. */
  readonly lateFee: Money;
  /** Lo que se retuvo del pozo y ya fue al fondo, descontado de la deuda (COPAYNI-60). */
  readonly retention: Money;
  /** `principal + lateFee`, el mismo total que ya mostraba la vista. */
  readonly total: Money;
}

export interface DebtBreakdownInput {
  /** Precio congelado del slot: `installments[turno - 1]` es lo que debía ese turno. */
  readonly installments: readonly Money[];
  /** Retención del pozo, cero si no la hubo. */
  readonly retention: Money;
  /** Turno del miembro: dice si ya había cobrado cuando se le expulsó. */
  readonly position: number;
  /** Turno de la cuota que causó la expulsión. */
  readonly expelledTurn: number;
  readonly expelledOn: LocalDate;
  readonly lateFee: Money;
  readonly startsOn: LocalDate;
  readonly cadence: Cadence;
  readonly turns: number;
  /** Día del mes en que vence la cuota en cadencia mensual (pending-scope R19). */
  readonly dueDay: number;
}

/**
 * El turno de la cuota que causó la expulsión, tal y como lo vio `CircleCycle.expel()`.
 *
 * `circle_expulsions` no guarda ese turno: guarda `period`, el mes de la cuota. Con cadencia
 * mensual el mes identifica el turno, pero con semanal o quincenal hay varios turnos en el mismo
 * mes y el mes deja de servir. Se resuelve por el cronograma, que es quien sabe qué turno vence
 * qué día, buscando el turno cuyo vencimiento cae dentro de ese mes y no después de la expulsión.
 */
export function expelledTurnOf(props: {
  period: string;
  expelledOn: LocalDate;
  startsOn: LocalDate;
  cadence: Cadence;
  turns: number;
  dueDay: number;
}): number | null {
  const { period, expelledOn } = props;
  const schedule = TurnSchedule.forCollection(props);
  const inPeriod = schedule
    .all()
    .filter(({ dueOn }) => dueOn.toString().startsWith(period) && !expelledOn.isBefore(dueOn));
  // El último del mes: si dos turnos de ese mes ya vencieron, la expulsión la causó el posterior,
  // porque el anterior habría expulsado antes (se expulsa por una sola cuota, R20).
  return inPeriod.at(-1)?.turn ?? null;
}

/**
 * Recompone la deuda. Devuelve `null` si los subtotales no cuadran con `total`, que es el total
 * guardado y el único dato autoritativo: antes que enseñar un desglose que no suma, no se enseña
 * ninguno.
 *
 * Con el esquema de hoy no debería ocurrir: `circle_memberships.price` es `NOT NULL` desde
 * COPAYNI-131 y es el mismo precio que usó la expulsión. El `null` es una **guarda**, no un caso
 * esperado, y existe porque la consecuencia de equivocarse es que operaciones negocie el pago
 * sobre una cifra inventada. Si alguna vez devuelve `null`, hay una incoherencia entre la deuda
 * guardada y el precio congelado que merece mirarse, no un desglose que falta.
 */
export function debtBreakdown(input: DebtBreakdownInput, total: Money): DebtBreakdown | null {
  const {
    installments,
    retention,
    position,
    expelledTurn,
    expelledOn,
    lateFee,
    startsOn,
    cadence,
    turns,
    dueDay,
  } = input;
  if (expelledTurn < 1 || expelledTurn > turns || installments.length < turns) return null;

  const currency = total.currency;
  const zero = Money.zero(currency);
  const sum = (amounts: readonly Money[]): Money =>
    amounts.reduce((acc, amount) => acc.add(amount), zero);
  const schedule = TurnSchedule.forCollection({ startsOn, cadence, turns, dueDay });

  // Los turnos anteriores cerraron con todas sus cuotas pagadas: cobró si su turno ya pasó. Es la
  // misma condición que aplica `CircleCycle.expel()`, y de ella depende qué cuotas entran.
  const alreadyPaidOut = position <= expelledTurn - 1;
  const owedTurns = alreadyPaidOut
    ? Array.from({ length: turns - expelledTurn + 1 }, (_unused, index) => expelledTurn + index)
    : [expelledTurn];

  const owed: DebtInstallment[] = owedTurns.map((turn) => ({
    turn,
    label: schedule.labelOf(turn),
    dueOn: schedule.dueOn(turn).toString(),
    amount: installments[turn - 1]!,
    lateFee: turn === expelledTurn ? lateFee : null,
  }));
  const overdue = owed.filter(({ turn }) => !expelledOn.isBefore(schedule.dueOn(turn)));
  const upcoming = owed.filter(({ turn }) => expelledOn.isBefore(schedule.dueOn(turn)));

  const overdueSubtotal = sum(overdue.map(({ amount }) => amount));
  const upcomingSubtotal = sum(upcoming.map(({ amount }) => amount));
  // La retención se acota a lo que se debe, igual que al expulsar: nunca deja la deuda negativa.
  const applied = alreadyPaidOut
    ? Money.of(Math.min(retention.amount, overdueSubtotal.add(upcomingSubtotal).amount), currency)
    : zero;
  const principal = overdueSubtotal.add(upcomingSubtotal).subtract(applied);
  const breakdown: DebtBreakdown = {
    overdue,
    upcoming,
    overdueSubtotal,
    upcomingSubtotal,
    principal,
    lateFee,
    retention: applied,
    total: principal.add(lateFee),
  };
  return breakdown.total.equals(total) ? breakdown : null;
}
