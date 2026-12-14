import {
  assertWaivable,
  isWaiverReason,
  WAIVER_REASONS,
  waivableLateFee,
} from '@src/modules/circles/domain/services/late-fee-waiver';
import { Money } from '@src/shared/domain/value-objects/money';

const pen = (amount: number) => Money.of(amount, 'PEN');

describe('condonar el cargo por mora: el techo (COPAYNI-143)', () => {
  it('lo condonable es el cargo menos lo ya condonado', () => {
    expect(waivableLateFee(pen(9_000), pen(0))).toEqual(pen(9_000));
    expect(waivableLateFee(pen(9_000), pen(6_000))).toEqual(pen(3_000));
    // Condonado del todo: no queda margen, y es cero, no un negativo.
    expect(waivableLateFee(pen(9_000), pen(9_000))).toEqual(pen(0));
  });

  it('acepta un importe dentro del techo, entero o parcial', () => {
    expect(() => assertWaivable(pen(9_000), pen(9_000))).not.toThrow();
    expect(() => assertWaivable(pen(1), pen(9_000))).not.toThrow();
  });

  it('rechaza más que el cargo y dice cuánto queda', () => {
    const thrown = ((): unknown => {
      try {
        assertWaivable(pen(9_001), pen(9_000));
        return null;
      } catch (error) {
        return error;
      }
    })();
    // El disponible viaja en los detalles: la pantalla dice cuánto queda, no solo que no se puede.
    expect(thrown).toMatchObject({
      message: 'No se puede condonar más que el cargo por mora aplicado',
      details: { amount: 'exceeds_late_fee', available: '9000' },
    });
  });

  it('dos condonaciones parciales no pueden sumar más que el cargo', () => {
    // La primera se lleva el 70 %; la segunda solo puede pedir el 30 % que queda.
    const available = waivableLateFee(pen(10_000), pen(7_000));
    expect(() => assertWaivable(pen(3_000), available)).not.toThrow();
    expect(() => assertWaivable(pen(3_001), available)).toThrow(/más que el cargo/);
  });

  it('rechaza cero, negativos y otra moneda', () => {
    expect(() => assertWaivable(pen(0), pen(9_000))).toThrow('mayor que cero');
    expect(() => assertWaivable(pen(-1), pen(9_000))).toThrow('mayor que cero');
    expect(() => assertWaivable(Money.of(1_000, 'USD'), pen(9_000))).toThrow(
      'La moneda no es la de la deuda',
    );
  });

  it('el catálogo de motivos es cerrado', () => {
    expect(WAIVER_REASONS).toEqual([
      'gateway_failure',
      'ayni_error',
      'goodwill',
      'legal_resolution',
    ]);
    expect(isWaiverReason('gateway_failure')).toBe(true);
    expect(isWaiverReason('porque-si')).toBe(false);
  });
});
