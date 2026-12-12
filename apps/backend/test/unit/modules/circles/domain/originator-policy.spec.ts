import {
  assertCanOriginate,
  OriginateNotAllowedError,
  type OriginatorProfile,
  originatorRestriction,
  type OriginatorSettings,
} from '@src/modules/circles/domain/services/originator-policy';

/**
 * Los umbrales decididos por el PO el 2026-12-02: seis cuotas para las dos, y una junta terminada
 * solo para la pública (COPAYNI-163).
 */
const DECIDED: OriginatorSettings = {
  minPaidInstallments: 6,
  minCompletedCircles: { public: 1, private: 0 },
};

const profile = (paidInstallments: number, completedCircles: number): OriginatorProfile => ({
  paidInstallments,
  completedCircles,
});

describe('Quién puede abrir una junta (COPAYNI-153)', () => {
  it('habilita a quien lleva las cuotas pedidas y una junta terminada', () => {
    expect(originatorRestriction(profile(6, 1), DECIDED, 'public')).toBeNull();
    expect(() => assertCanOriginate(profile(6, 1), DECIDED, 'public')).not.toThrow();
  });

  it('no habilita por una cuota de menos', () => {
    expect(originatorRestriction(profile(5, 1), DECIDED, 'public')).toBe(
      'payment_history_required',
    );
  });

  it('pide la junta terminada aunque la racha de pago sobre', () => {
    // El caso que separa las dos decisiones: historial de pago impecable, pero nadie ha visto
    // todavía a esta persona llegar al final de una junta.
    expect(originatorRestriction(profile(24, 0), DECIDED, 'public')).toBe(
      'completed_circle_required',
    );
  });

  it('informa cuánto falta, no solo que falta', () => {
    // La app escribe «te faltan 2 cuotas» con esto; sin los dos números tendría que recalcular
    // la regla por su cuenta, y sería la segunda definición del permiso.
    expect(() => assertCanOriginate(profile(4, 1), DECIDED, 'public')).toThrow(
      expect.objectContaining({
        code: 'ORIGINATE_NOT_ALLOWED',
        details: { reason: 'payment_history_required', required: '6', current: '4' },
      }),
    );
  });

  it('el motivo que informa es el que falta, no siempre el primero', () => {
    expect(() => assertCanOriginate(profile(9, 0), DECIDED, 'public')).toThrow(
      expect.objectContaining({
        details: { reason: 'completed_circle_required', required: '1', current: '0' },
      }),
    );
  });

  it('con los dos umbrales en cero cualquiera puede abrir una junta', () => {
    // Es la configuración de lanzamiento si se decide arrancar el pool sin historial de nadie:
    // apagar la puerta tiene que ser un cambio de parámetro, no de código.
    const open: OriginatorSettings = {
      minPaidInstallments: 0,
      minCompletedCircles: { public: 0, private: 0 },
    };
    expect(originatorRestriction(profile(0, 0), open, 'public')).toBeNull();
  });

  it('es un 422 y no un 403: la regla no se cumple todavía, pero se cumplirá', () => {
    expect(new OriginateNotAllowedError('payment_history_required', 6, 0).kind).toBe('domain');
  });
});

/**
 * El perfil privado es más ligero que el público (COPAYNI-163).
 *
 * El caso que estas pruebas describen es el de la épica: una persona que paga bien desde hace
 * medio año y nunca ha llegado al final de una junta en la app. Hoy es la mayoría —el producto no
 * lleva un año en el aire—, y con el perfil público sería **nadie**: con juntas mensuales de 6
 * turnos, la primera junta terminada no existe hasta medio año después de la primera unión.
 */
describe('Abrir una junta privada pide menos (COPAYNI-163)', () => {
  /** Paga desde hace seis meses; ninguna junta terminada todavía. */
  const NUEVA = profile(6, 0);

  it('deja abrir la privada a quien paga bien y no ha terminado ninguna junta', () => {
    expect(originatorRestriction(NUEVA, DECIDED, 'private')).toBeNull();
    expect(() => assertCanOriginate(NUEVA, DECIDED, 'private')).not.toThrow();
  });

  it('a esa misma persona le niega la pública, y por la junta terminada', () => {
    // Las dos mitades del ticket en una: el mismo perfil, las dos respuestas. Si esta prueba
    // pasara con el mismo resultado en las dos visibilidades, la regla no estaría distinguiendo
    // nada y el error no se vería en ninguna otra parte.
    expect(() => assertCanOriginate(NUEVA, DECIDED, 'public')).toThrow(
      expect.objectContaining({
        details: { reason: 'completed_circle_required', required: '1', current: '0' },
      }),
    );
  });

  it('la privada no perdona las cuotas: cinco no bastan', () => {
    /*
     * Lo que el ticket subraya: el perfil privado es **más ligero, no inexistente**. La
     * plataforma mantiene su exposición porque el fondo de garantía responde igual si alguien
     * deja de pagar después de cobrar, y el historial de pago es la única señal que queda.
     */
    expect(originatorRestriction(profile(5, 0), DECIDED, 'private')).toBe(
      'payment_history_required',
    );
    expect(() => assertCanOriginate(profile(5, 0), DECIDED, 'private')).toThrow(
      expect.objectContaining({
        details: { reason: 'payment_history_required', required: '6', current: '5' },
      }),
    );
  });

  it('informa el umbral de su visibilidad, no el de la otra', () => {
    /*
     * Si Riesgo decide que el juicio del grupo no basta, el umbral privado sube y la app tiene que
     * poder escribir «te falta 1 junta terminada» con el número de la privada. Informar el de la
     * pública diría una cifra que a esta persona no se le aplica.
     */
    const estricta: OriginatorSettings = {
      minPaidInstallments: 6,
      minCompletedCircles: { public: 3, private: 1 },
    };
    expect(() => assertCanOriginate(NUEVA, estricta, 'private')).toThrow(
      expect.objectContaining({
        details: { reason: 'completed_circle_required', required: '1', current: '0' },
      }),
    );
  });

  it('los dos perfiles salen de la configuración, no del código', () => {
    // El criterio de finalización del ticket. Con la privada igual de dura que la pública, la
    // diferencia desaparece sin tocar una línea: es un parámetro y no una excepción cableada.
    const iguales: OriginatorSettings = {
      minPaidInstallments: 6,
      minCompletedCircles: { public: 1, private: 1 },
    };
    expect(originatorRestriction(NUEVA, iguales, 'private')).toBe('completed_circle_required');

    // Y al contrario: una pública tan ligera como la privada también es una decisión publicable.
    const abiertas: OriginatorSettings = {
      minPaidInstallments: 6,
      minCompletedCircles: { public: 0, private: 0 },
    };
    expect(originatorRestriction(NUEVA, abiertas, 'public')).toBeNull();
  });
});
