import {
  BusinessParametersService,
  type ParameterEnvironment,
} from '@src/modules/parameters/application/business-parameters.service';
import {
  type BusinessParametersPort,
  type ParameterVersion,
  type ParameterVersionsPort,
} from '@src/modules/parameters/application/ports';
import { canonicalText } from '@src/modules/parameters/domain/canonical';
import { validateEnvironment } from '@src/config/env.validation';
import { type CurrencySettings } from '@src/shared/application/ports/currencies.port';
import { ExchangeRates } from '@src/shared/domain/value-objects/exchange-rates';
import { TEST_ENV } from '@test/setup-env';
import { TestClock } from '@test/support/create-test-app';

/**
 * El puerto de parámetros de negocio para las pruebas (COPAYNI-133, paso 3).
 *
 * Es el **servicio de verdad** sobre un repositorio sin versiones publicadas, no un objeto con
 * `current()` falso, y eso es deliberado: así una prueba que da un valor imposible falla aquí por
 * el tipo que declara el catálogo, igual que fallaría en producción, y no más adelante con un
 * `NaN` disfrazado. Lo único simulado es que nadie publicó nada.
 *
 * Lo que no se pasa en `overrides` resuelve desde el entorno de pruebas ya validado, así que una
 * prueba declara **solo la clave que le importa** y las otras 51 valen lo que valen hoy. Es lo que
 * evita que migrar un punto de lectura obligue a enumerar el catálogo en cada sitio de
 * construcción.
 */
const NO_VERSIONS: ParameterVersionsPort = {
  effectiveOn: () => Promise.resolve(new Map<string, ParameterVersion>()),
  historyOf: () => Promise.resolve([]),
  publish: () => Promise.resolve(),
};

/** Se valida una sola vez: son 52 claves y cada construcción lo pedía de nuevo. */
let validated: Record<string, unknown> | null = null;
const environment = (): Record<string, unknown> => {
  validated ??= validateEnvironment({ ...TEST_ENV }) as unknown as Record<string, unknown>;
  return validated;
};

export const testParameters = (
  overrides: Record<string, string | number> = {},
): BusinessParametersPort => {
  const env = environment();
  const asParameters: ParameterEnvironment = {
    canonical: (key) => (key in overrides ? String(overrides[key]) : canonicalText(env[key])),
    timeZone: 'America/Lima',
  };
  return new BusinessParametersService(NO_VERSIONS, asParameters, new TestClock());
};

/** Las monedas del entorno de pruebas: PEN oficial, sin conversiones que compliquen un importe. */
export const TEST_CURRENCIES: CurrencySettings = {
  official: 'PEN',
  supported: ['PEN'],
  rates: ExchangeRates.create('PEN', {}),
};
