import {
  InvalidPayoutToleranceError,
  matchOf,
  payoutWindow,
  withinWindow,
} from '@src/modules/circles/domain/services/circle-matching';
import { Money } from '@src/shared/domain/value-objects/money';

const pen = (amount: number): Money => Money.of(amount, 'PEN');

/**
 * La franja de pozos que acepta el emparejamiento (COPAYNI-155).
 *
 * Lo que hay que demostrar no es la aritmética de los puntos básicos, que es de `Money`: es que
 * **cero sigue siendo exacto**, porque de eso depende que desplegar el margen no cambie a nadie
 * de cesta, y que la franja no se abra por la moneda, que no es comparable.
 */
describe('Franja de emparejamiento por pozo (COPAYNI-155)', () => {
  it('sin margen la franja es un solo punto: el pozo pedido', () => {
    const window = payoutWindow(pen(400000), 0);

    expect(window.min.amount).toBe(400000);
    expect(window.max.amount).toBe(400000);
    expect(withinWindow(pen(400000), window)).toBe(true);
    // Un céntimo de diferencia ya queda fuera, que es el emparejamiento anterior a COPAYNI-155.
    expect(withinWindow(pen(399999), window)).toBe(false);
    expect(withinWindow(pen(400001), window)).toBe(false);
  });

  it('la franja es simétrica alrededor del pozo pedido', () => {
    const window = payoutWindow(pen(400000), 1000);

    expect(window.min.amount).toBe(360000);
    expect(window.max.amount).toBe(440000);
  });

  it('el margen es relativo, así que no alcanza lo mismo en todo el rango', () => {
    // El salto del catálogo son 50.000. Con 1000 bps no se alcanza el monto contiguo desde
    // ninguno de los dos extremos; con 1667 sí desde el bajo, y desde el alto bastan 834.
    expect(withinWindow(pen(350000), payoutWindow(pen(300000), 1000))).toBe(false);
    expect(withinWindow(pen(350000), payoutWindow(pen(300000), 1667))).toBe(true);
    // 833 se queda a 20 céntimos: el margen se redondea al céntimo, así que el bps que hace
    // falta es el de arriba. Es la clase de borde que decide si una cesta se une o no.
    expect(withinWindow(pen(550000), payoutWindow(pen(600000), 833))).toBe(false);
    expect(withinWindow(pen(550000), payoutWindow(pen(600000), 834))).toBe(true);
  });

  it('una moneda distinta nunca entra en la franja, por cerca que esté el número', () => {
    const window = payoutWindow(pen(400000), 2000);

    expect(withinWindow(Money.of(400000, 'USD'), window)).toBe(false);
  });

  it('rechaza un margen que no es un entero no negativo', () => {
    expect(() => payoutWindow(pen(400000), -1)).toThrow(InvalidPayoutToleranceError);
    expect(() => payoutWindow(pen(400000), 10.5)).toThrow(InvalidPayoutToleranceError);
  });

  it('la junta ofrecida se declara exacta solo si coincide al céntimo', () => {
    expect(matchOf(pen(400000), pen(400000))).toBe('exact');
    expect(matchOf(pen(400000), pen(400001))).toBe('nearby');
    expect(matchOf(pen(400000), pen(350000))).toBe('nearby');
  });
});
