import { CircleBasket } from '@src/modules/circles/domain/value-objects/circle-basket';
import { InvalidCircleTermsError } from '@src/modules/circles/domain/value-objects/circle-terms';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';

const pen = (minor: number) => Money.of(minor, 'PEN');

const basket = (props: { payout?: Money; turns?: number; cadence?: Cadence } = {}): CircleBasket =>
  CircleBasket.of({
    payout: props.payout ?? pen(600_000),
    turns: props.turns ?? 6,
    cadence: props.cadence ?? Cadence.monthly,
  });

/**
 * La cesta (COPAYNI-157): lo que tiene que coincidir para acabar en la misma junta.
 *
 * Lo que hay que fijar es qué **no** lleva. Si llevara la fecha de arranque, quien se apunta hoy y
 * quien se apunta en tres semanas estarían en dos colas distintas que no se juntarían nunca, que
 * es justo el problema que la cola existe para resolver.
 */
describe('CircleBasket (COPAYNI-157)', () => {
  it('iguala dos cestas con el mismo pozo, turnos y cadencia, y la fecha no interviene', () => {
    expect(basket().equals(basket())).toBe(true);

    // La misma cesta produce juntas con arranques distintos según el día en que nazca, y sigue
    // siendo la misma cesta.
    const noviembre = basket().termsStarting(LocalDate.parse('2026-11-01'));
    const diciembre = basket().termsStarting(LocalDate.parse('2026-12-01'));
    expect(noviembre.payout.equals(diciembre.payout)).toBe(true);
    expect(noviembre.startsOn.toString()).toBe('2026-11-01');
    expect(diciembre.startsOn.toString()).toBe('2026-12-01');
  });

  it('distingue las cestas que el emparejamiento distingue', () => {
    expect(basket().equals(basket({ payout: pen(300_000) }))).toBe(false);
    expect(basket({ turns: 12 }).equals(basket({ turns: 6 }))).toBe(false);
    expect(basket().equals(basket({ cadence: Cadence.weekly }))).toBe(false);
    expect(
      basket().equals(
        CircleBasket.of({ payout: Money.of(600_000, 'USD'), turns: 6, cadence: Cadence.monthly }),
      ),
    ).toBe(false);
  });

  it('no existe si la junta que debería producir sería inválida', () => {
    // El pozo tiene que repartirse en cuotas exactas: nadie espera en una cola que no puede nacer.
    expect(() => basket({ payout: pen(600_001) })).toThrow(InvalidCircleTermsError);
    expect(() => basket({ turns: 1 })).toThrow(InvalidCircleTermsError);
    expect(() => basket({ payout: pen(0) })).toThrow(InvalidCircleTermsError);
  });
});
