import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type CadenceId } from '../value-objects/cadence';
import { type Period } from '../../../../shared/domain/value-objects/period';

/** Una cuota del usuario, con lo necesario para saber si la pagó a tiempo. */
export interface InstallmentRecord {
  period: Period;
  dueOn: LocalDate;
  /** `pending`, `paid`, `overdue`, `defaulted`, `retained` o `deducted`. */
  status: string;
  /** Día del pago en la zona horaria del negocio; `null` si no se pagó con un cobro. */
  paidOn: LocalDate | null;
  /**
   * Cadencia de la junta de esa cuota. Opcional porque solo la necesita quien resuelve la gracia
   * por cuota (COPAYNI-153): la gracia no es la misma en todas —3 días al mes, 2 quincenal, 1
   * semanal—, y juzgar una cuota semanal con la mensual la daría por pagada a tiempo tres días
   * después de dejar de estarlo.
   */
  cadence?: CadenceId;
}

/** `on_time`: todas sus cuotas pagadas hasta el fin de la gracia; `late`: alguna no. */
export type MonthStatus = 'on_time' | 'late' | 'pending';

export interface StreakMonth {
  period: Period;
  status: MonthStatus;
}

export interface PaymentStreak {
  /** Meses seguidos con las cuotas pagadas a tiempo, contando desde el último mes cerrado. */
  months: number;
  /** Los últimos meses con cuotas, del más antiguo al más reciente. */
  lastMonths: StreakMonth[];
}

/** Las cuotas que la retención o la deducción del payout pagan solas cuentan como a tiempo. */
const PAID_AUTOMATICALLY = new Set(['retained', 'deducted']);

/**
 * Si esa cuota se pagó a tiempo. Se exporta porque la racha en **cuotas** (COPAYNI-153) usa la
 * misma regla que la racha en meses, y tener dos definiciones de «a tiempo» era la forma segura
 * de que una se moviera sin la otra.
 */
export function installmentStatus(
  installment: InstallmentRecord,
  today: LocalDate,
  graceDays: number,
): MonthStatus {
  const graceEnd = installment.dueOn.addDays(graceDays);
  if (PAID_AUTOMATICALLY.has(installment.status)) return 'on_time';
  if (installment.status === 'paid') {
    return installment.paidOn && !installment.paidOn.isAfter(graceEnd) ? 'on_time' : 'late';
  }
  if (installment.status === 'defaulted') return 'late';
  // Pendiente o vencida en gracia: todavía puede pagarse a tiempo.
  return today.isAfter(graceEnd) ? 'late' : 'pending';
}

/**
 * Racha de pagos a tiempo (COPAYNI-82, D11): meses seguidos en que todas las cuotas del usuario,
 * en todos sus círculos, se pagaron hasta el fin de la gracia. Pagar dentro de la gracia no la
 * rompe; la mora sí. Los meses que todavía pueden pagarse a tiempo no cuentan ni la rompen.
 */
export function paymentStreak(
  installments: readonly InstallmentRecord[],
  today: LocalDate,
  graceDays: number,
  lastMonthsCount = 4,
): PaymentStreak {
  const byPeriod = new Map<string, StreakMonth>();
  for (const installment of installments) {
    const key = installment.period.toString();
    const status = installmentStatus(installment, today, graceDays);
    const current = byPeriod.get(key);
    // Un mes es tan bueno como su peor cuota: late > pending > on_time.
    if (!current || status === 'late' || (status === 'pending' && current.status === 'on_time')) {
      byPeriod.set(key, { period: installment.period, status });
    }
  }
  // Del más reciente al más antiguo: a va después de b si b es posterior.
  const months = [...byPeriod.values()].sort((a, b) => a.period.monthsUntil(b.period));
  let streak = 0;
  for (const month of months) {
    if (month.status === 'pending') {
      if (streak === 0) continue;
      break;
    }
    if (month.status === 'late') break;
    streak += 1;
  }
  return { months: streak, lastMonths: months.slice(0, lastMonthsCount).reverse() };
}

/**
 * Vencimientos seguidos cumplidos, contando desde el último ya resuelto (COPAYNI-153).
 *
 * Es la **unidad en que el PO fijó el permiso para originar**: seis cuotas consecutivas sin mora,
 * no seis meses. La distinción no es cosmética desde que hay tres cadencias habilitadas: en
 * semanal un mes tiene cuatro o cinco cuotas, así que contar meses pediría seis veces más
 * historial a quien paga cada semana que a quien paga al mes.
 *
 * **Cuenta vencimientos, no filas**, y ahí hay una decisión que el ticket no fija: quien está en
 * dos juntas paga dos cuotas en la misma fecha, y contarlas por separado le daría el permiso en la
 * mitad del tiempo que a quien está en una. Eso convertiría el umbral en «cuántas juntas tienes»
 * cuando lo que quiere medir es «cuánto tiempo llevas pagando bien», así que una fecha de
 * vencimiento cuenta una vez y vale lo que su peor cuota. Queda pendiente de confirmar con el PO;
 * si prefiere la lectura literal, el cambio es no agrupar.
 *
 * Se agrupa y ordena por día de vencimiento y no por periodo: el periodo es mensual, y en semanal
 * o quincenal varias cuotas caen en el mismo, de modo que el periodo no da un orden entre ellas.
 * Se ordena aquí en lugar de exigírselo al adaptador porque de este número depende un permiso: el
 * día que otra implementación del puerto devuelva las filas en otro orden, la regla tiene que
 * seguir dando lo mismo.
 *
 * La gracia llega **por cuota** y no como un número, porque no es la misma en cada cadencia. Con
 * la mensual aplicada a todas, una cuota semanal pagada con dos días de retraso contaría como a
 * tiempo pese a estar en mora, y el permiso se daría por un historial que el motor de morosidad
 * no reconoce. `paymentStreak`, que es informativa, sigue usando una sola gracia.
 *
 * Los vencimientos que todavía pueden pagarse a tiempo no cuentan ni rompen la racha, igual que en
 * la racha mensual: la cuota que vence hoy no es un impago todavía.
 */
export function paidInstallmentStreak(
  installments: readonly InstallmentRecord[],
  today: LocalDate,
  graceDaysFor: (installment: InstallmentRecord) => number,
): number {
  const byDueDate = new Map<string, MonthStatus>();
  for (const installment of installments) {
    const key = installment.dueOn.toString();
    const status = installmentStatus(installment, today, graceDaysFor(installment));
    const current = byDueDate.get(key);
    // Un vencimiento es tan bueno como su peor cuota: late > pending > on_time.
    if (!current || status === 'late' || (status === 'pending' && current === 'on_time')) {
      byDueDate.set(key, status);
    }
  }
  // Del vencimiento más reciente al más antiguo; las claves son `YYYY-MM-DD`, que ordena bien.
  const ordered = [...byDueDate.entries()].sort(([a], [b]) => (a < b ? 1 : -1));
  let streak = 0;
  for (const [, status] of ordered) {
    if (status === 'pending') {
      // Lo pendiente del final se salta; una vez empezada a contar, un hueco pendiente en medio la
      // corta, porque no hay evidencia de que se pagara.
      if (streak === 0) continue;
      break;
    }
    if (status === 'late') break;
    streak += 1;
  }
  return streak;
}
