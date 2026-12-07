import { validateEnvironment } from '@src/config/env.validation';
import { type JoinConfigRepositoryPort } from '@src/modules/circles/application/ports/join-config-repository.port';
import { ParameterJoinConfigRepository } from '@src/modules/circles/infrastructure/persistence/parameter-join-config.repository';
import { currencySettingsFrom } from '@src/shared/application/currency-settings';
import { currenciesResolver } from '@test/support/join-circle.fixture';
import { testParameters } from '@test/support/business-parameters.fixture';

import { TEST_ENV } from '../../../setup-env';

/**
 * El adaptador real sobre el puerto de parámetros real y las monedas reales (COPAYNI-133, paso 3).
 *
 * Antes se montaba con un `ConfigModule` de verdad porque el adaptador leía del entorno en su
 * constructor. Ahora resuelve por vigencia, así que la integración que importa comprobar es otra:
 * que las siete claves del paquete salen del puerto y que el dominio sigue imponiendo lo suyo.
 * `testParameters` es el servicio de verdad sin versiones publicadas, de modo que cada valor es el
 * del entorno validado salvo el que la prueba cambia a propósito.
 *
 * Las que empiezan por «impide arrancar» ya no pasan por el adaptador: son invariantes de la
 * configuración y se comprueban donde viven. Eso es exactamente lo que se quería del cambio —que
 * la reja no dependa de que alguien construya un objeto al arrancar—, y `assertPayoutRange` hace
 * que el mismo invariante valga para una propuesta del back-office.
 */
const repositoryWith = (
  overrides: Record<string, string | number> = {},
  currencies: Partial<Parameters<typeof currencySettingsFrom>[0]> = {},
): JoinConfigRepositoryPort =>
  new ParameterJoinConfigRepository(
    testParameters(overrides),
    currenciesResolver(
      currencySettingsFrom({
        DEFAULT_CURRENCY: 'PEN',
        SUPPORTED_CURRENCIES: ['PEN'],
        EXCHANGE_RATES: [],
        ...currencies,
      }),
    ),
  );

describe('ParameterJoinConfigRepository', () => {
  it('construye la configuración de unión con la moneda por defecto', async () => {
    const config = await repositoryWith().getForUser('user-1');

    expect(config.payoutRange.min).toMatchObject({ amount: 300_000, currency: 'PEN' });
    expect(config.payoutRange.max).toMatchObject({ amount: 12_000_000, currency: 'PEN' });
    expect(config.payoutRange.step).toMatchObject({ amount: 50_000, currency: 'PEN' });
    expect(config.savingProgramMax).toMatchObject({ amount: 100_000_000, currency: 'PEN' });
    expect(config.userPayoutLimit).toBeNull();
  });

  it('usa la moneda configurada para todos los montos', async () => {
    const config = await repositoryWith(
      {},
      { DEFAULT_CURRENCY: 'USD', SUPPORTED_CURRENCIES: ['USD'] },
    ).getForUser('u');

    expect(config.payoutRange.currency).toBe('USD');
    expect(config.savingProgramMax.currency).toBe('USD');
  });

  it('deriva los montos en USD con el tipo de cambio fijo, en saltos parejos (M6)', async () => {
    const repository = repositoryWith(
      {},
      { SUPPORTED_CURRENCIES: ['PEN', 'USD'], EXCHANGE_RATES: ['USD:3.75'] },
    );
    const config = await repository.getForUser('u', 'USD');

    // PEN 3.000–120.000 en saltos de 500 → USD 800–32.000 en saltos de 100.
    expect(config.payoutRange.min).toMatchObject({ amount: 80_000, currency: 'USD' });
    expect(config.payoutRange.max).toMatchObject({ amount: 3_200_000, currency: 'USD' });
    expect(config.payoutRange.step).toMatchObject({ amount: 10_000, currency: 'USD' });
    // PEN 1.000.000 → USD 266.666, hacia abajo y en unidades enteras.
    expect(config.savingProgramMax).toMatchObject({ amount: 26_666_600, currency: 'USD' });
    expect((await repository.getForUser('u')).payoutRange.currency).toBe('PEN');
  });

  it('rechaza una moneda que no está habilitada', async () => {
    await expect(repositoryWith().getForUser('u', 'USD')).rejects.toMatchObject({
      details: { currency: 'not_supported' },
    });
  });

  it('el rango de turnos vigente sustituye a la lista de duraciones (COPAYNI-125)', async () => {
    // Las dos únicas claves del catálogo que pueden faltar: si están, mandan ellas.
    const config = await repositoryWith({ CIRCLE_TURNS_MIN: 4, CIRCLE_TURNS_MAX: 8 }).getForUser(
      'u',
    );

    expect(config.durationOptions).toEqual([4, 5, 6, 7, 8]);
    // Sin ellas vuelve la lista cerrada que trae el entorno de pruebas.
    expect((await repositoryWith().getForUser('u')).durationOptions).toEqual(
      TEST_ENV.CIRCLE_DURATION_OPTIONS.split(',').map(Number),
    );
  });

  describe('invariantes que impiden arrancar, y ahora también publicar', () => {
    const withEnv = (overrides: Record<string, string>) => () =>
      validateEnvironment({ ...TEST_ENV, ...overrides });

    it('una moneda habilitada sin tipo de cambio', () => {
      expect(withEnv({ SUPPORTED_CURRENCIES: 'PEN,USD', EXCHANGE_RATES: '' })).toThrow(
        /EXCHANGE_RATES: Falta el tipo de cambio de USD/,
      );
    });

    it('la moneda oficial fuera de las habilitadas', () => {
      expect(withEnv({ SUPPORTED_CURRENCIES: 'USD', EXCHANGE_RATES: 'USD:3.75' })).toThrow(
        /debe incluir la moneda oficial/,
      );
    });

    it('un rango de payout que no se alcanza con saltos completos', () => {
      expect(withEnv({ JOIN_PAYOUT_MAX: '12000001' })).toThrow(
        /JOIN_PAYOUT_MIN, JOIN_PAYOUT_MAX y JOIN_PAYOUT_STEP: El máximo debe alcanzarse con saltos completos/,
      );
    });
  });
});
