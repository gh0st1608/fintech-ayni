import { readFileSync } from 'fs';
import { join } from 'path';

import { FAKE_OTP_CODE } from '@/infrastructure/auth/InMemoryAuthApi';
import { createTestContainer } from '@test/fakes/createTestContainer';

import { createContainer } from './container';
import { loadEnv, parseEnv } from './env';

describe('parseEnv', () => {
  it('aplica valores por defecto cuando solo se define la URL de la API', () => {
    expect(parseEnv({ apiUrl: 'https://api.example.com/v1' })).toEqual({
      appEnv: 'dev',
      apiUrl: 'https://api.example.com/v1',
      defaultLanguage: 'es',
      defaultCurrency: 'PEN',
      httpTimeoutMs: 15000,
      authApi: 'http',
      circlesApi: 'http',
      profileApi: 'http',
      payoutsApi: 'http',
      paymentsApi: 'http',
      paymentTokenizer: 'unconfigured',
      documentsApi: 'http',
      referralsApi: 'http',
      savingsApi: 'http',
      notificationsApi: 'http',
      helpApi: 'http',
    });
  });

  it.each([
    'authApi',
    'circlesApi',
    'profileApi',
    'payoutsApi',
    'paymentsApi',
    'documentsApi',
    'referralsApi',
    'savingsApi',
    'notificationsApi',
    'helpApi',
  ] as const)('solo admite %s falsa en dev', (key) => {
    const base = { apiUrl: 'https://api.example.com/v1', [key]: 'fake' };
    expect(parseEnv({ ...base, appEnv: 'dev' })[key]).toBe('fake');
    expect(() => parseEnv({ ...base, appEnv: 'prod' })).toThrow(new RegExp(key));
  });

  it('los enlaces legales deben ser https; vacíos cuentan como no definidos', () => {
    const base = { apiUrl: 'https://api.example.com/v1' };
    expect(parseEnv({ ...base, termsUrl: '' }).termsUrl).toBeUndefined();
    expect(parseEnv({ ...base, privacyUrl: 'https://ayni.pe/privacy' }).privacyUrl).toBe(
      'https://ayni.pe/privacy',
    );
    expect(() => parseEnv({ ...base, termsUrl: 'http://ayni.pe/terms' })).toThrow(/termsUrl/);
  });

  it('convierte el timeout a número', () => {
    expect(parseEnv({ apiUrl: 'https://a.io', httpTimeoutMs: '5000' }).httpTimeoutMs).toBe(5000);
  });

  it('falla nombrando las variables inválidas sin mostrar sus valores', () => {
    const invalid = () => parseEnv({ apiUrl: 'no-es-url', defaultCurrency: 'soles' });
    expect(invalid).toThrow(/Invalid configuration: apiUrl, defaultCurrency/);
    expect(invalid).not.toThrow(/no-es-url|soles/);
  });

  it('loadEnv lee las variables EXPO_PUBLIC_*', () => {
    expect(loadEnv()).toMatchObject({
      apiUrl: 'https://api.test.local/v1',
      defaultCurrency: 'PEN',
    });
  });
});

describe('createContainer', () => {
  it('conecta los casos de uso con los adaptadores recibidos', async () => {
    const { container, adapters } = createTestContainer();

    const challenge = await container.auth.startAuthentication.execute('ana@mail.com');
    await container.auth.verifyOtp.execute({
      challengeId: challenge.challengeId,
      code: FAKE_OTP_CODE,
      rememberMe: true,
    });
    expect(adapters.tokenStorage.tokens).not.toBeNull();
    await expect(container.auth.restoreSession.execute()).resolves.toBe('authenticated');

    await container.i18n.changeLanguage.execute('en');
    expect(adapters.languagePreference.stored).toBe('en');
    await expect(container.i18n.resolveLanguage.execute()).resolves.toBe('en');
  });

  it('expone el ambiente configurado a la presentación', () => {
    expect(createTestContainer().container.config.environment).toBe('dev');
  });

  it('la pasarela simulada solo se admite en dev', () => {
    const base = { apiUrl: 'https://api.example.com/v1', paymentTokenizer: 'fake' };
    expect(parseEnv({ ...base, appEnv: 'dev' }).paymentTokenizer).toBe('fake');
    expect(() => parseEnv({ ...base, appEnv: 'prod' })).toThrow();
  });

  it('Mercado Pago exige la public key y no admite una de prueba en prod', () => {
    const base = { apiUrl: 'https://api.example.com/v1', paymentTokenizer: 'mercadopago' };
    expect(() => parseEnv({ ...base, appEnv: 'dev' })).toThrow(/mercadoPagoPublicKey/);
    expect(() => parseEnv({ ...base, mercadoPagoPublicKey: '' })).toThrow(/mercadoPagoPublicKey/);
    expect(() => parseEnv({ ...base, mercadoPagoPublicKey: 'pk 123' })).toThrow();
    const sandbox = parseEnv({ ...base, appEnv: 'staging', mercadoPagoPublicKey: 'TEST-abc-123' });
    expect(sandbox.mercadoPagoPublicKey).toBe('TEST-abc-123');
    expect(() =>
      parseEnv({ ...base, appEnv: 'prod', mercadoPagoPublicKey: 'TEST-abc-123' }),
    ).toThrow(/mercadoPagoPublicKey/);
    expect(
      parseEnv({ ...base, appEnv: 'prod', mercadoPagoPublicKey: 'APP_USR-abc-123' })
        .mercadoPagoPublicKey,
    ).toBe('APP_USR-abc-123');
  });

  it('marca el sandbox de pagos con la pasarela simulada o una public key de prueba', () => {
    const apiUrl = 'https://api.example.com/v1';
    const sandboxOf = (raw: Parameters<typeof parseEnv>[0]) =>
      createContainer(parseEnv({ apiUrl, ...raw }), createTestContainer().adapters).config
        .paymentsSandbox;
    expect(sandboxOf({ paymentTokenizer: 'fake' })).toBe(true);
    expect(
      sandboxOf({ paymentTokenizer: 'mercadopago', mercadoPagoPublicKey: 'TEST-abc-123' }),
    ).toBe(true);
    expect(
      sandboxOf({
        appEnv: 'prod',
        paymentTokenizer: 'mercadopago',
        mercadoPagoPublicKey: 'APP_USR-abc-123',
      }),
    ).toBe(false);
    expect(sandboxOf({ paymentTokenizer: 'unconfigured' })).toBe(false);
  });
});

/**
 * Las variables que un perfil de `eas.json` lleva dentro son la única configuración de ese APK:
 * los archivos .env están fuera del repositorio y no llegan a un build en la nube. Si no pasaran
 * esta validación, el APK compilaría y moriría al arrancar con `Invalid configuration`.
 */
describe('perfiles de eas.json con variables propias', () => {
  /** Las variables del perfil, con los nombres que espera `parseEnv`. */
  const profileEnv = (profile: string): Record<string, string> => {
    const path = join(__dirname, '..', '..', 'eas.json');
    const eas = JSON.parse(readFileSync(path, 'utf8')) as {
      build: Record<string, { env?: Record<string, string> }>;
    };
    const env = eas.build[profile]?.env;
    if (!env) throw new Error(`El perfil ${profile} de eas.json no declara variables`);
    return Object.fromEntries(
      Object.entries(env).map(([name, value]) => [
        name
          .replace('EXPO_PUBLIC_', '')
          .toLowerCase()
          .replace(/_(.)/g, (_unused, letter: string) => letter.toUpperCase()),
        value,
      ]),
    );
  };

  const ADAPTERS = [
    'authApi',
    'circlesApi',
    'profileApi',
    'payoutsApi',
    'paymentsApi',
    'documentsApi',
    'referralsApi',
    'savingsApi',
    'notificationsApi',
    'helpApi',
  ] as const;

  it.each(['preview', 'tunnel'])('%s arranca sin ningún archivo .env', (profile) => {
    expect(parseEnv(profileEnv(profile)).appEnv).toBe('dev');
  });

  it('preview no deja ningún adaptador apuntando a un backend real', () => {
    const env = parseEnv(profileEnv('preview'));
    for (const key of ADAPTERS) expect(env[key]).toBe('fake');
    expect(env.paymentTokenizer).toBe('fake');
  });

  it('tunnel apunta entero al backend, por https y sin tokenizador real', () => {
    const env = parseEnv(profileEnv('tunnel'));
    for (const key of ADAPTERS) expect(env[key]).toBe('http');
    // Es un APK de release y se reparte: en claro no podría hablar con la API, y la public key
    // de Mercado Pago no se commitea. El backend de desarrollo simula la pasarela igual.
    expect(env.apiUrl.startsWith('https://')).toBe(true);
    expect(env.paymentTokenizer).toBe('fake');
    expect(env.mercadoPagoPublicKey).toBeUndefined();
  });
});
