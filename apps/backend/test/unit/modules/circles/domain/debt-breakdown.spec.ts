import {
  debtBreakdown,
  expelledTurnOf,
  type DebtBreakdownInput,
} from '@src/modules/circles/domain/services/debt-breakdown';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';

/**
 * El desglose de la deuda de un expulsado (COPAYNI-142).
 *
 * La vista de Mora muestra un número y operaciones no puede defenderlo en una conversación: a la
 * persona le parece que se le cobra por meses en los que ya no está en la junta. Estas pruebas
 * fijan de qué se compone ese número, y sobre todo **que la suma del desglose sea exactamente el
 * número que ya se mostraba**: un desglose que no cuadra con el total es peor que no tenerlo,
 * porque invita a negociar sobre una cifra equivocada.
 */
describe('Desglose de la deuda de un expulsado (COPAYNI-142)', () => {
  const PEN = 'PEN';
  const soles = (amount: number) => Money.of(amount * 100, PEN);
  /** Diez turnos de S/300: el precio congelado de un slot normal. */
  const DIEZ_CUOTAS = Array.from({ length: 10 }, () => soles(300));

  const base = (overrides: Partial<DebtBreakdownInput> = {}): DebtBreakdownInput => ({
    installments: DIEZ_CUOTAS,
    retention: Money.zero(PEN),
    position: 1,
    expelledTurn: 4,
    expelledOn: LocalDate.parse('2027-04-05'),
    lateFee: soles(9),
    startsOn: LocalDate.parse('2027-01-01'),
    cadence: Cadence.monthly,
    turns: 10,
    dueDay: 1,
    ...overrides,
  });

  describe('quien ya cobró el pozo debe sus cuotas restantes (R20)', () => {
    // Turno 1: cobró en enero. Se le expulsa por la cuota de abril, el turno 4.
    const input = base({ position: 1, expelledTurn: 4 });
    // Siete cuotas de S/300 (abril a octubre) más el cargo de la vencida.
    const total = soles(300 * 7).add(soles(9));

    it('separa la vencida de las que todavía no vencían', () => {
      const debt = debtBreakdown(input, total)!;

      expect(debt.overdue.map(({ turn }) => turn)).toEqual([4]);
      expect(debt.upcoming.map(({ turn }) => turn)).toEqual([5, 6, 7, 8, 9, 10]);
    });

    it('los subtotales suman exactamente el total que ya mostraba la vista', () => {
      const debt = debtBreakdown(input, total)!;

      expect(debt.overdueSubtotal.amount).toBe(soles(300).amount);
      expect(debt.upcomingSubtotal.amount).toBe(soles(300 * 6).amount);
      expect(debt.principal.amount).toBe(soles(300 * 7).amount);
      expect(debt.total.equals(total)).toBe(true);
    });

    it('el capital y el cargo por mora van por separado', () => {
      const debt = debtBreakdown(input, total)!;

      // Son dos conceptos y se negocian distinto: el desglose no los mezcla en una sola cifra.
      expect(debt.principal.equals(debt.total)).toBe(false);
      expect(debt.lateFee.amount).toBe(soles(9).amount);
      expect(debt.principal.add(debt.lateFee).equals(debt.total)).toBe(true);
    });

    it('solo la cuota que causó la expulsión lleva cargo', () => {
      const debt = debtBreakdown(input, total)!;

      expect(debt.overdue[0]!.lateFee?.amount).toBe(soles(9).amount);
      // Sobre una cuota que nunca venció no se devengó ningún cargo.
      expect(debt.upcoming.every(({ lateFee }) => lateFee === null)).toBe(true);
    });

    it('descuenta la retención que ya se fue al fondo (COPAYNI-60)', () => {
      const conRetencion = base({ retention: soles(600) });
      const conDescuento = soles(300 * 7)
        .subtract(soles(600))
        .add(soles(9));

      const debt = debtBreakdown(conRetencion, conDescuento)!;

      expect(debt.retention.amount).toBe(soles(600).amount);
      // El capital baja, pero las cuotas se siguen viendo enteras: la retención es un componente
      // propio y no una resta escondida en los subtotales.
      expect(debt.overdueSubtotal.add(debt.upcomingSubtotal).amount).toBe(soles(300 * 7).amount);
      expect(debt.principal.amount).toBe(soles(300 * 7 - 600).amount);
    });

    it('la retención nunca deja la deuda en negativo', () => {
      // Se le expulsa en el último turno: debe una sola cuota y su retención la supera.
      const input = base({ position: 1, expelledTurn: 10, retention: soles(600) });

      const debt = debtBreakdown(input, soles(9))!;

      expect(debt.retention.amount).toBe(soles(300).amount);
      expect(debt.principal.isZero()).toBe(true);
    });
  });

  describe('quien fue expulsado antes de su turno debe una sola cuota', () => {
    it('no se le cobran los turnos que le quedaban', () => {
      // Turno 8, expulsado por la cuota de abril: todavía no había cobrado nada.
      const input = base({ position: 8, expelledTurn: 4 });

      const debt = debtBreakdown(input, soles(300).add(soles(9)))!;

      expect(debt.overdue.map(({ turn }) => turn)).toEqual([4]);
      // Lo contrario de R20, y es lo correcto: lo pagado se le devuelve al cerrar la junta.
      expect(debt.upcoming).toEqual([]);
      expect(debt.upcomingSubtotal.isZero()).toBe(true);
    });

    it('no se le descuenta retención, porque no cobró pozo del que retener', () => {
      const input = base({ position: 8, expelledTurn: 4, retention: soles(600) });

      const debt = debtBreakdown(input, soles(300).add(soles(9)))!;

      expect(debt.retention.isZero()).toBe(true);
    });
  });

  describe('cada cuota se identifica por su turno y su día, no por su mes (COPAYNI-118)', () => {
    it('en semanal la etiqueta nombra la semana y su fecha', () => {
      const input = base({
        cadence: Cadence.weekly,
        startsOn: LocalDate.parse('2027-01-04'),
        expelledTurn: 2,
        expelledOn: LocalDate.parse('2027-01-14'),
      });

      const debt = debtBreakdown(input, soles(300 * 9).add(soles(9)))!;

      // Cuatro turnos caen en enero: el mes no identificaría ninguno.
      expect(debt.overdue[0]!.label).toBe('Semana 2 · 2027-01-11');
      expect(debt.upcoming[0]!.label).toBe('Semana 3 · 2027-01-18');
      expect(debt.upcoming[0]!.dueOn).toBe('2027-01-18');
    });

    it('en mensual nombra el mes y respeta el día de cobro de la política (R19)', () => {
      const input = base({ dueDay: 5, expelledOn: LocalDate.parse('2027-04-20') });

      const debt = debtBreakdown(input, soles(300 * 7).add(soles(9)))!;

      expect(debt.overdue[0]!.label).toBe('Mes 4 · 2027-04-05');
      expect(debt.upcoming[0]!.dueOn).toBe('2027-05-05');
    });
  });

  describe('antes que un desglose que no suma, ninguno', () => {
    it('devuelve null si lo recompuesto no cuadra con el total guardado', () => {
      // Es una guarda, no un caso esperado: el precio congelado es obligatorio desde COPAYNI-131
      // y es el que usó la expulsión. Si alguna vez no cuadra, lo que hay es una incoherencia
      // entre la deuda guardada y el precio, y enseñarla como desglose llevaría a negociar el
      // pago sobre una cifra inventada.
      expect(debtBreakdown(base(), soles(999))).toBeNull();
    });

    it('devuelve null si el turno de la expulsión queda fuera del cronograma', () => {
      expect(debtBreakdown(base({ expelledTurn: 11 }), soles(300))).toBeNull();
      expect(debtBreakdown(base({ expelledTurn: 0 }), soles(300))).toBeNull();
    });

    it('devuelve null si el precio congelado tiene menos cuotas que turnos la junta', () => {
      const input = base({ installments: DIEZ_CUOTAS.slice(0, 4) });

      expect(debtBreakdown(input, soles(300 * 7).add(soles(9)))).toBeNull();
    });
  });

  describe('el turno de la expulsión se deduce del cronograma, no del mes', () => {
    const schedule = {
      startsOn: LocalDate.parse('2027-01-01'),
      cadence: Cadence.monthly,
      turns: 10,
      dueDay: 1,
    };

    it('en mensual el mes identifica el turno', () => {
      expect(
        expelledTurnOf({
          ...schedule,
          period: '2027-04',
          expelledOn: LocalDate.parse('2027-04-05'),
        }),
      ).toBe(4);
    });

    it('en semanal toma el último turno de ese mes que ya había vencido', () => {
      // Enero tiene cuatro turnos semanales; la expulsión del 14 solo pudo causarla el segundo.
      expect(
        expelledTurnOf({
          startsOn: LocalDate.parse('2027-01-04'),
          cadence: Cadence.weekly,
          turns: 10,
          dueDay: 1,
          period: '2027-01',
          expelledOn: LocalDate.parse('2027-01-14'),
        }),
      ).toBe(2);
    });

    it('devuelve null si ningún turno de ese mes había vencido', () => {
      expect(
        expelledTurnOf({
          ...schedule,
          period: '2028-09',
          expelledOn: LocalDate.parse('2027-04-05'),
        }),
      ).toBeNull();
    });
  });
});
