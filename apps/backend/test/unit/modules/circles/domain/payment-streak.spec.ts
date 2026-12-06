import {
  type InstallmentRecord,
  paidInstallmentStreak,
  paymentStreak,
} from '@src/modules/circles/domain/services/payment-streak';
import { type CadenceId } from '@src/modules/circles/domain/value-objects/cadence';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Period } from '@src/shared/domain/value-objects/period';

const GRACE_DAYS = 3;
const day = (value: string) => LocalDate.parse(value);

/** Una cuota que vence el día 5 de `period`, pagada el día `paidDay` (o sin pagar). */
function installment(
  period: string,
  status: string,
  paidDay: number | null = null,
): InstallmentRecord {
  return {
    period: Period.parse(period),
    dueOn: day(`${period}-05`),
    status,
    paidOn: paidDay === null ? null : day(`${period}-${String(paidDay).padStart(2, '0')}`),
  };
}

const streakOn = (today: string, installments: InstallmentRecord[]) =>
  paymentStreak(installments, day(today), GRACE_DAYS);
const summary = (today: string, installments: InstallmentRecord[]) => {
  const streak = streakOn(today, installments);
  return {
    months: streak.months,
    last: streak.lastMonths.map(({ period, status }) => `${period.toString()}:${status}`),
  };
};

describe('Racha de pagos a tiempo (COPAYNI-82)', () => {
  it('cuenta los meses seguidos pagados hasta el fin de la gracia', () => {
    expect(
      summary('2026-12-20', [
        installment('2026-09', 'paid', 5),
        installment('2026-10', 'paid', 2),
        installment('2026-11', 'paid', 8),
        installment('2026-12', 'paid', 5),
      ]),
    ).toEqual({
      months: 4,
      last: ['2026-09:on_time', '2026-10:on_time', '2026-11:on_time', '2026-12:on_time'],
    });
  });

  it('pagar dentro de la gracia no la rompe; pagar después de la gracia, sí', () => {
    // Noviembre se pagó el 9: un día después del fin de la gracia (8).
    expect(
      summary('2026-12-20', [
        installment('2026-10', 'paid', 5),
        installment('2026-11', 'paid', 9),
        installment('2026-12', 'paid', 7),
      ]),
    ).toMatchObject({ months: 1, last: ['2026-10:on_time', '2026-11:late', '2026-12:on_time'] });
  });

  it('la mora la rompe y una cuota todavía pagable no cuenta ni la rompe', () => {
    expect(
      summary('2027-01-06', [
        installment('2026-10', 'paid', 5),
        installment('2026-11', 'paid', 5),
        installment('2026-12', 'paid', 5),
        // Enero vence el 5 y está en gracia hasta el 8: todavía puede pagarse a tiempo.
        installment('2027-01', 'overdue'),
      ]),
    ).toMatchObject({ months: 3, last: expect.arrayContaining(['2027-01:pending']) });
    expect(
      summary('2027-01-09', [installment('2026-12', 'paid', 5), installment('2027-01', 'overdue')]),
    ).toMatchObject({ months: 0 });
    expect(
      summary('2027-02-20', [
        installment('2026-12', 'paid', 5),
        installment('2027-01', 'defaulted'),
      ]),
    ).toMatchObject({ months: 0 });
  });

  it('las cuotas que paga la retención o la deducción del payout cuentan como a tiempo', () => {
    expect(
      summary('2027-03-20', [
        installment('2027-01', 'deducted'),
        installment('2027-02', 'retained'),
        installment('2027-03', 'paid', 4),
      ]).months,
    ).toBe(3);
  });

  it('con varios círculos, un mes cuenta solo si todas sus cuotas se pagaron a tiempo', () => {
    expect(
      summary('2026-12-20', [
        installment('2026-11', 'paid', 5),
        installment('2026-12', 'paid', 5),
        installment('2026-12', 'paid', 15),
      ]),
    ).toMatchObject({ months: 0, last: ['2026-11:on_time', '2026-12:late'] });
  });

  it('sin cuotas no hay racha', () => {
    expect(streakOn('2026-12-20', [])).toEqual({ months: 0, lastMonths: [] });
  });
});

/** Una cuota que vence el día `due` de `period`, de una junta de esa cadencia. */
function dueOn(
  date: string,
  status: string,
  paidDate: string | null = null,
  cadence: CadenceId = 'monthly',
): InstallmentRecord {
  return {
    period: Period.parse(date.slice(0, 7)),
    dueOn: day(date),
    status,
    paidOn: paidDate === null ? null : day(paidDate),
    cadence,
  };
}

/** La gracia real de cada cadencia en el entorno de desarrollo: 3 al mes, 2 quincenal, 1 semanal. */
const GRACE_BY_CADENCE: Record<string, number> = { monthly: 3, biweekly: 2, weekly: 1 };
const realGrace = (installment: InstallmentRecord): number =>
  GRACE_BY_CADENCE[installment.cadence ?? 'monthly']!;

const paidStreak = (today: string, installments: InstallmentRecord[]) =>
  paidInstallmentStreak(installments, day(today), realGrace);

describe('Vencimientos seguidos cumplidos, que habilitan a originar (COPAYNI-153)', () => {
  it('cuenta los vencimientos seguidos pagados hasta el fin de la gracia', () => {
    expect(
      paidStreak('2026-12-20', [
        dueOn('2026-09-05', 'paid', '2026-09-05'),
        dueOn('2026-10-05', 'paid', '2026-10-08'),
        dueOn('2026-11-05', 'paid', '2026-11-01'),
        dueOn('2026-12-05', 'paid', '2026-12-05'),
      ]),
    ).toBe(4);
  });

  it('una mora corta la racha y solo cuenta lo posterior', () => {
    expect(
      paidStreak('2026-12-20', [
        dueOn('2026-09-05', 'paid', '2026-09-05'),
        dueOn('2026-10-05', 'defaulted'),
        dueOn('2026-11-05', 'paid', '2026-11-05'),
        dueOn('2026-12-05', 'paid', '2026-12-05'),
      ]),
    ).toBe(2);
  });

  it('cuenta en cuotas y no en meses, que es lo que cambia en semanal', () => {
    // Seis cuotas semanales son mes y medio: contar meses pediría seis veces más historial a quien
    // paga cada semana que a quien paga al mes, y el umbral es el mismo para los dos.
    const weekly = ['11-03', '11-10', '11-17', '11-24', '12-01', '12-08'].map((date) =>
      dueOn(`2026-${date}`, 'paid', `2026-${date}`, 'weekly'),
    );
    expect(paidStreak('2026-12-20', weekly)).toBe(6);
  });

  it('juzga cada cuota con la gracia de su cadencia', () => {
    // Pagada dos días tarde: a tiempo en una junta mensual (3 de gracia), en mora en una semanal
    // (1). Juzgarlas todas con la mensual daría el permiso por cuotas que el motor cobró con mora.
    const late = (cadence: CadenceId) => [dueOn('2026-12-05', 'paid', '2026-12-07', cadence)];
    expect(paidStreak('2026-12-20', late('monthly'))).toBe(1);
    expect(paidStreak('2026-12-20', late('weekly'))).toBe(0);
  });

  it('dos juntas que vencen el mismo día no dan el permiso en la mitad del tiempo', () => {
    // Tres meses en dos juntas son seis cuotas, pero tres vencimientos: lo que mide la regla es
    // cuánto tiempo lleva pagando bien, no en cuántas juntas está.
    const twoCircles = ['2026-10-05', '2026-11-05', '2026-12-05'].flatMap((date) => [
      dueOn(date, 'paid', date),
      dueOn(date, 'paid', date),
    ]);
    expect(paidStreak('2026-12-20', twoCircles)).toBe(3);
  });

  it('un vencimiento con una cuota impagada no cuenta, aunque la otra esté pagada', () => {
    // Vale lo que su peor cuota: estar al día en una junta no tapa la mora de la otra.
    expect(
      paidStreak('2026-12-20', [
        dueOn('2026-11-05', 'paid', '2026-11-05'),
        dueOn('2026-12-05', 'paid', '2026-12-05'),
        dueOn('2026-12-05', 'defaulted'),
      ]),
    ).toBe(0);
  });

  it('lo que todavía puede pagarse a tiempo no cuenta ni rompe la racha', () => {
    expect(
      paidStreak('2026-12-06', [
        dueOn('2026-10-05', 'paid', '2026-10-05'),
        dueOn('2026-11-05', 'paid', '2026-11-05'),
        dueOn('2026-12-05', 'pending'),
      ]),
    ).toBe(2);
  });

  it('las cuotas que paga la retención o la deducción cuentan como a tiempo', () => {
    expect(
      paidStreak('2026-12-20', [dueOn('2026-11-05', 'retained'), dueOn('2026-12-05', 'deducted')]),
    ).toBe(2);
  });

  it('no depende del orden en que lleguen las filas', () => {
    const records = [
      dueOn('2026-10-05', 'paid', '2026-10-05'),
      dueOn('2026-11-05', 'defaulted'),
      dueOn('2026-12-05', 'paid', '2026-12-05'),
    ];
    expect(paidStreak('2026-12-20', [...records].reverse())).toBe(
      paidStreak('2026-12-20', records),
    );
  });

  it('sin cuotas no hay racha', () => {
    expect(paidStreak('2026-12-20', [])).toBe(0);
  });
});
