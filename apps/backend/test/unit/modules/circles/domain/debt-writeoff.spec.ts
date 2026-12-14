import {
  assertWriteOffAllowed,
  isWriteOffReason,
  WRITE_OFF_REASONS,
  writeOffCeiling,
  type RefundPosition,
} from '@src/modules/circles/domain/services/debt-writeoff';
import { Money } from '@src/shared/domain/value-objects/money';

const pen = (amount: number): Money => Money.of(amount, 'PEN');
/** El piso que fijó el PO (R20): 500 bps sobre lo pagado. */
const FLOOR = 500;
/** Quien ya cobró el pozo no tiene devolución: el piso no le aplica. */
const NO_REFUND: RefundPosition = { paid: null, refund: null };

describe('quita de deuda (COPAYNI-144)', () => {
  describe('catálogo de motivos', () => {
    it('reconoce los del catálogo y rechaza cualquier otro', () => {
      expect(WRITE_OFF_REASONS.every((reason) => isWriteOffReason(reason))).toBe(true);
      expect(isWriteOffReason('porque sí')).toBe(false);
      expect(isWriteOffReason('gateway_failure')).toBe(false);
    });
  });

  describe('writeOffCeiling', () => {
    it('sin devolución que proteger, el techo es el saldo entero', () => {
      expect(writeOffCeiling(pen(300_000), NO_REFUND, FLOOR)).toEqual(pen(300_000));
    });

    it('con la penalidad justo en el piso, el techo sigue siendo el saldo entero', () => {
      // Pagó 400 000 y su devolución es el 95 %: quitarle toda la deuda lo deja perdiendo
      // exactamente el 5 %, que es lo que el piso exige. No hay nada que recortar.
      const position = { paid: pen(400_000), refund: pen(380_000) };
      expect(writeOffCeiling(pen(300_000), position, FLOOR)).toEqual(pen(300_000));
    });

    it('con la penalidad por encima del piso, el techo tampoco lo recorta', () => {
      const position = { paid: pen(400_000), refund: pen(360_000) };
      expect(writeOffCeiling(pen(300_000), position, FLOOR)).toEqual(pen(300_000));
    });

    it('con una penalidad congelada por debajo del piso, el techo recorta la quita', () => {
      // Una junta antigua congeló el 2 %: su devolución (392 000) ya supera lo que el piso deja
      // recuperar (380 000). El exceso, 12 000, es lo que la quita no puede además perdonar.
      const position = { paid: pen(400_000), refund: pen(392_000) };
      expect(writeOffCeiling(pen(300_000), position, FLOOR)).toEqual(pen(288_000));
    });

    it('si la devolución excede el piso más que el saldo, no se puede quitar nada', () => {
      const position = { paid: pen(400_000), refund: pen(400_000) };
      expect(writeOffCeiling(pen(10_000), position, FLOOR)).toEqual(pen(0));
    });
  });

  describe('assertWriteOffAllowed', () => {
    const allow = (amount: Money, outstanding: Money, position = NO_REFUND): void =>
      assertWriteOffAllowed({ amount, outstanding, position, floorBps: FLOOR });

    it('deja quitar hasta el saldo entero', () => {
      expect(() => allow(pen(300_000), pen(300_000))).not.toThrow();
      expect(() => allow(pen(1), pen(300_000))).not.toThrow();
    });

    it('rechaza cero y negativos', () => {
      expect(() => allow(pen(0), pen(300_000))).toThrow(/mayor que cero/);
      expect(() => allow(pen(-1), pen(300_000))).toThrow(/mayor que cero/);
    });

    it('rechaza otra moneda', () => {
      expect(() => allow(Money.of(100, 'USD'), pen(300_000))).toThrow(/moneda/);
    });

    it('rechaza más que el saldo y dice cuánto queda', () => {
      const thrown = ((): unknown => {
        try {
          allow(pen(300_001), pen(300_000));
          return null;
        } catch (error) {
          return error;
        }
      })();
      expect(thrown).toMatchObject({
        message: 'No se puede quitar más que el saldo pendiente de la deuda',
        details: { amount: 'exceeds_outstanding', available: '300000' },
      });
    });

    it('rechaza la que violaría el piso y dice hasta cuánto llega', () => {
      const position = { paid: pen(400_000), refund: pen(392_000) };
      const thrown = ((): unknown => {
        try {
          assertWriteOffAllowed({
            amount: pen(290_000),
            outstanding: pen(300_000),
            position,
            floorBps: FLOOR,
          });
          return null;
        } catch (error) {
          return error;
        }
      })();
      expect(thrown).toMatchObject({
        message: expect.stringContaining('penalidad mínima del 5 %'),
        details: { amount: 'breaches_penalty_floor', available: '288000' },
      });
    });
  });
});
