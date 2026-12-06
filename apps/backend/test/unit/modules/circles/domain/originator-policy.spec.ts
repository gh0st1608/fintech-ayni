import {
  assertCanOriginate,
  OriginateNotAllowedError,
  type OriginatorProfile,
  originatorRestriction,
  type OriginatorSettings,
} from '@src/modules/circles/domain/services/originator-policy';

/** Los umbrales decididos por el PO el 2026-12-02: seis cuotas y una junta terminada. */
const DECIDED: OriginatorSettings = { minPaidInstallments: 6, minCompletedCircles: 1 };

const profile = (paidInstallments: number, completedCircles: number): OriginatorProfile => ({
  paidInstallments,
  completedCircles,
});

describe('Quién puede abrir una junta (COPAYNI-153)', () => {
  it('habilita a quien lleva las cuotas pedidas y una junta terminada', () => {
    expect(originatorRestriction(profile(6, 1), DECIDED)).toBeNull();
    expect(() => assertCanOriginate(profile(6, 1), DECIDED)).not.toThrow();
  });

  it('no habilita por una cuota de menos', () => {
    expect(originatorRestriction(profile(5, 1), DECIDED)).toBe('payment_history_required');
  });

  it('pide la junta terminada aunque la racha de pago sobre', () => {
    // El caso que separa las dos decisiones: historial de pago impecable, pero nadie ha visto
    // todavía a esta persona llegar al final de una junta.
    expect(originatorRestriction(profile(24, 0), DECIDED)).toBe('completed_circle_required');
  });

  it('informa cuánto falta, no solo que falta', () => {
    // La app escribe «te faltan 2 cuotas» con esto; sin los dos números tendría que recalcular
    // la regla por su cuenta, y sería la segunda definición del permiso.
    expect(() => assertCanOriginate(profile(4, 1), DECIDED)).toThrow(
      expect.objectContaining({
        code: 'ORIGINATE_NOT_ALLOWED',
        details: { reason: 'payment_history_required', required: '6', current: '4' },
      }),
    );
  });

  it('el motivo que informa es el que falta, no siempre el primero', () => {
    expect(() => assertCanOriginate(profile(9, 0), DECIDED)).toThrow(
      expect.objectContaining({
        details: { reason: 'completed_circle_required', required: '1', current: '0' },
      }),
    );
  });

  it('con los dos umbrales en cero cualquiera puede abrir una junta', () => {
    // Es la configuración de lanzamiento si se decide arrancar el pool sin historial de nadie:
    // apagar la puerta tiene que ser un cambio de parámetro, no de código.
    const open: OriginatorSettings = { minPaidInstallments: 0, minCompletedCircles: 0 };
    expect(originatorRestriction(profile(0, 0), open)).toBeNull();
  });

  it('es un 422 y no un 403: la regla no se cumple todavía, pero se cumplirá', () => {
    expect(new OriginateNotAllowedError('payment_history_required', 6, 0).kind).toBe('domain');
  });
});
