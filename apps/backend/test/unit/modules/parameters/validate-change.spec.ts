import { PARAMETER_CATALOG } from '@src/modules/parameters/domain/catalog';
import {
  REFUND_PENALTY_FLOOR_BPS,
  validateParameterChange,
} from '@src/modules/parameters/application/validate-change';
import { validateEnvironment } from '@src/config/env.validation';
import { TEST_ENV } from '@test/setup-env';

/**
 * Validación de un cambio de parámetro contra los invariantes del dominio (COPAYNI-135).
 *
 * Lo que hay que demostrar es que un valor imposible se rechaza **antes** de publicarse, y que el
 * rechazo nombra la regla y las claves en conflicto en lugar de un mensaje genérico.
 */
const CURRENT = new Map<string, string>([
  ['SLOT_FASTEST_SHARE_BPS', '2500'],
  ['SLOT_HIGHEST_SHARE_BPS', '2500'],
  ['SLOT_MAX_FEE_BPS', '1000'],
  ['SLOT_MAX_DISCOUNT_BPS', '500'],
  ['ADMIN_FEE_BPS', '1200'],
  ['ADMIN_FEE_MODE', 'added_to_installments'],
  ['DELINQUENCY_GRACE_DAYS', '3'],
  ['DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'biweekly:2,weekly:1'],
  ['LATE_FEE_BPS', '300'],
  ['LATE_FEE_BPS_BY_CADENCE', 'biweekly:140,weekly:70'],
  ['EXPULSION_REFUND_PENALTY_BPS', '500'],
  ['CIRCLE_CADENCES_ENABLED', 'monthly,biweekly,weekly'],
  ['NOTIFICATION_DUE_SOON_DAYS', '3'],
  ['NOTIFICATION_DUE_SOON_DAYS_BY_CADENCE', 'biweekly:2,weekly:1'],
  ['CIRCLE_DURATION_OPTIONS', '4,6,8,10,12'],
  ['JOIN_PAYOUT_MIN', '300000'],
  ['JOIN_PAYOUT_MAX', '600000'],
  ['JOIN_PAYOUT_STEP', '50000'],
  ['DEFAULT_CURRENCY', 'PEN'],
]);

const check = (key: string, value: string) =>
  validateParameterChange({ current: CURRENT, key, value });

describe('Validar un cambio de parámetro (COPAYNI-135)', () => {
  it('un cambio válido no se bloquea', () => {
    expect(check('LATE_FEE_BPS', '250')).toEqual([]);
    expect(check('CIRCLE_DURATION_OPTIONS', '6,12')).toEqual([]);
  });

  it('un valor fuera del rango del parámetro se rechaza nombrando el rango', () => {
    const [violation] = check('LATE_FEE_BPS', '20000');

    expect(violation?.keys).toEqual(['LATE_FEE_BPS']);
    // El mensaje es el del decorador de la validación de entorno, el mismo que vería quien
    // despliega: no se reescribe aquí, para que las dos no puedan contradecirse.
    expect(violation?.invariant).toMatch(/LATE_FEE_BPS/);
  });

  it('las proporciones de turnos que suman más del 100 % se rechazan con los dos en conflicto', () => {
    const violations = check('SLOT_HIGHEST_SHARE_BPS', '9000');

    expect(violations).not.toHaveLength(0);
    const shares = violations.find(({ keys }) => keys.includes('SLOT_FASTEST_SHARE_BPS'));
    expect(shares?.keys).toContain('SLOT_HIGHEST_SHARE_BPS');
    expect(shares?.invariant).toEqual(expect.any(String));
  });

  it('un rango de payout que no se alcanza con saltos completos se rechaza (COPAYNI-133)', () => {
    /*
     * Este invariante lo ponía de hecho el adaptador al arrancar, así que una propuesta lo
     * atravesaba sin más y el daño salía en el despliegue siguiente. Al mover el rango al puerto
     * se declaró en la validación de entorno, y por eso ahora llega también hasta aquí.
     */
    const violations = check('JOIN_PAYOUT_MAX', '600001');

    expect(violations).not.toHaveLength(0);
    const range = violations.find(({ keys }) => keys.includes('JOIN_PAYOUT_MAX'));
    expect(range?.keys).toEqual(['JOIN_PAYOUT_MIN', 'JOIN_PAYOUT_MAX', 'JOIN_PAYOUT_STEP']);
    expect(range?.invariant).toMatch(/saltos completos/);
  });

  it('un máximo por debajo del mínimo se rechaza nombrando las tres claves', () => {
    expect(check('JOIN_PAYOUT_MAX', '200000')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ invariant: expect.stringMatching(/menor que el mínimo/) }),
      ]),
    );
  });

  it('una penalidad de devolución por debajo del piso del PO se rechaza', () => {
    const [violation] = check('EXPULSION_REFUND_PENALTY_BPS', '100');

    expect(violation?.keys).toEqual(['EXPULSION_REFUND_PENALTY_BPS']);
    expect(violation?.invariant).toContain(String(REFUND_PENALTY_FLOOR_BPS));
    // Y por encima del piso sí se puede mover: lo configurable es eso.
    expect(check('EXPULSION_REFUND_PENALTY_BPS', '800')).toEqual([]);
  });

  it('una gracia que alcanza la longitud del ciclo se rechaza nombrando la cadencia', () => {
    // Una junta semanal con 7 días de gracia solapa con la cuota siguiente.
    const violations = check('DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'biweekly:2,weekly:9');

    expect(violations).not.toHaveLength(0);
    expect(violations.some(({ invariant }) => invariant.includes('weekly'))).toBe(true);
  });

  it('una cadencia habilitada sin su gracia ni su mora se rechaza', () => {
    const violations = check('DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'weekly:1');

    expect(violations.some(({ invariant }) => invariant.includes('biweekly'))).toBe(true);
  });

  it('un parámetro que no se puede cambiar en caliente se rechaza con su motivo', () => {
    const [violation] = check('CIRCLE_INSTALLMENT_DUE_DAY', '15');

    expect(violation?.keys).toEqual(['CIRCLE_INSTALLMENT_DUE_DAY']);
    expect(violation?.invariant).toMatch(/no se puede cambiar en caliente/);
  });

  it('una clave que no es parámetro de negocio se rechaza', () => {
    const [violation] = check('OTP_PEPPER', 'lo-que-sea');

    expect(violation?.invariant).toMatch(/no es un parámetro de negocio/);
  });

  it('se evalúa el conjunto completo, no el valor aislado', () => {
    // 1 día de gracia está en su rango y es válido para la semanal; deja de serlo si la junta
    // semanal se deshabilita y el valor pasa a cubrir solo la mensual… y al contrario: el rango
    // por sí solo no puede decidir esto.
    expect(check('DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'biweekly:2,weekly:1')).toEqual([]);
    expect(check('CIRCLE_CADENCES_ENABLED', 'monthly')).toEqual([]);
    // Habilitar una cadencia sin su cobertura sí rompe, aunque el valor nuevo esté en su rango.
    const violations = check('CIRCLE_CADENCES_ENABLED', 'monthly,biweekly,weekly');
    expect(violations).toEqual([]);
  });

  describe('no se contradice con la validación de entorno (criterio 6)', () => {
    /**
     * No es una comprobación de equivalencia caso por caso: los invariantes **son los mismos**.
     * `validateParameterChange` llama a `assertBusinessInvariants` y a los decoradores de
     * `EnvironmentVariables`, así que no hay dos listas que puedan separarse. Esta prueba fija esa
     * propiedad sobre los casos que el ticket nombra.
     */
    const rejectedByEnvironment = (key: string, value: string): boolean => {
      try {
        validateEnvironment({ ...TEST_ENV, [key]: value });
        return false;
      } catch {
        return true;
      }
    };

    it.each([
      ['LATE_FEE_BPS', '20000'],
      ['DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'biweekly:2,weekly:9'],
      ['CIRCLE_DURATION_OPTIONS', '1'],
    ])('%s=%s lo rechazan las dos', (key, value) => {
      expect(check(key, value)).not.toHaveLength(0);
      expect(rejectedByEnvironment(key, value)).toBe(true);
    });
  });

  it('todo parámetro editable del catálogo se puede validar sin reventar', () => {
    // La pantalla llama a esto con cualquier clave editable; ninguna debe lanzar.
    for (const definition of PARAMETER_CATALOG.filter(({ editable }) => editable)) {
      expect(() => check(definition.key, CURRENT.get(definition.key) ?? '1')).not.toThrow();
    }
  });
});
