import { validateEnvironment } from '@src/config/env.validation';

const REQUIRED = {
  DEFAULT_CURRENCY: 'PEN',
  JOIN_PAYOUT_MIN: '300000',
  JOIN_PAYOUT_MAX: '12000000',
  JOIN_PAYOUT_STEP: '50000',
  SAVING_PROGRAM_MAX: '100000000',
  CIRCLE_DURATION_OPTIONS: '6,10,12',
  DB_HOST: 'localhost',
  DB_NAME: 'ayni',
  DB_USERNAME: 'ayni',
  DB_PASSWORD: 'secreto',
};

describe('validateEnvironment', () => {
  it('aplica los valores por defecto y convierte los tipos', () => {
    const env = validateEnvironment({ ...REQUIRED, PATH: '/usr/bin' });

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      LOG_LEVEL: 'info',
      CORS_ALLOWED_ORIGINS: [],
      TRUST_PROXY: false,
      REQUEST_TIMEOUT: 30000,
      BODY_LIMIT: '100kb',
      ENABLE_SWAGGER: false,
      JOIN_PAYOUT_MIN: 300000,
    });
  });

  it('interpreta booleanos y listas desde el texto original', () => {
    const env = validateEnvironment({
      ...REQUIRED,
      PORT: '8080',
      TRUST_PROXY: 'true',
      ENABLE_SWAGGER: 'false',
      CORS_ALLOWED_ORIGINS: 'https://ayni.pe, http://localhost:8081',
    });

    expect(env.PORT).toBe(8080);
    expect(env.TRUST_PROXY).toBe(true);
    expect(env.ENABLE_SWAGGER).toBe(false);
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(['https://ayni.pe', 'http://localhost:8081']);
  });

  it('falla nombrando cada variable inválida, sin mostrar su valor', () => {
    const secret = 'valor-secreto-no-imprimir';
    const validate = () =>
      validateEnvironment({
        ...REQUIRED,
        PORT: '70000',
        ENABLE_SWAGGER: secret,
        CORS_ALLOWED_ORIGINS: 'no-es-una-url',
        DEFAULT_CURRENCY: undefined,
      });

    expect(validate).toThrow(/Configuración inválida/);
    expect(validate).toThrow(/PORT/);
    expect(validate).toThrow(/ENABLE_SWAGGER/);
    expect(validate).toThrow(/CORS_ALLOWED_ORIGINS/);
    expect(validate).toThrow(/DEFAULT_CURRENCY debe ser un código ISO 4217/);
    expect(validate).not.toThrow(new RegExp(secret));
  });

  it('exige los montos de unión a un círculo', () => {
    expect(() => validateEnvironment({ DEFAULT_CURRENCY: 'PEN' })).toThrow(
      /JOIN_PAYOUT_MIN[\s\S]*JOIN_PAYOUT_MAX[\s\S]*JOIN_PAYOUT_STEP[\s\S]*SAVING_PROGRAM_MAX/,
    );
  });

  describe('observabilidad', () => {
    it('no exporta nada por defecto y no exige endpoint', () => {
      expect(validateEnvironment(REQUIRED)).toMatchObject({
        DEPLOYMENT_ENVIRONMENT: 'local',
        ENABLE_TRACING: false,
        ENABLE_METRICS: false,
        ENABLE_LOGGING: false,
      });
    });

    it.each(['ENABLE_TRACING', 'ENABLE_METRICS', 'ENABLE_LOGGING'])(
      'exige OTEL_EXPORTER_OTLP_ENDPOINT si %s=true',
      (flag) => {
        expect(() => validateEnvironment({ ...REQUIRED, [flag]: 'true' })).toThrow(
          /OTEL_EXPORTER_OTLP_ENDPOINT/,
        );
        expect(
          validateEnvironment({
            ...REQUIRED,
            [flag]: 'true',
            OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.com:4318',
          }),
        ).toMatchObject({ [flag]: true });
      },
    );

    it('rechaza un ambiente inválido, un endpoint sin http(s) y una license key vacía', () => {
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          ENABLE_TRACING: 'true',
          OTEL_EXPORTER_OTLP_ENDPOINT: 'grpc://collector:4317',
          DEPLOYMENT_ENVIRONMENT: 'Producción',
          NEW_RELIC_LICENSE_KEY: '',
        }),
      ).toThrow(
        /DEPLOYMENT_ENVIRONMENT[\s\S]*OTEL_EXPORTER_OTLP_ENDPOINT[\s\S]*NEW_RELIC_LICENSE_KEY/,
      );
    });

    it('nunca muestra la license key en el error', () => {
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          ENABLE_TRACING: 'yes',
          NEW_RELIC_LICENSE_KEY: 'secreta-123',
        }),
      ).toThrow(expect.objectContaining({ message: expect.not.stringContaining('secreta-123') }));
    });
  });

  describe('CIRCLE_DURATION_OPTIONS', () => {
    it('convierte la lista en enteros', () => {
      expect(
        validateEnvironment({ ...REQUIRED, CIRCLE_DURATION_OPTIONS: '6, 12,24' })
          .CIRCLE_DURATION_OPTIONS,
      ).toEqual([6, 12, 24]);
    });

    it.each([
      ['vacía', ''],
      ['con texto', '6,doce'],
      ['con 1 mes', '1,6'],
      ['con repetidos', '6,6'],
      ['con decimales', '6.5'],
    ])('rechaza una lista %s', (_case, value) => {
      expect(() => validateEnvironment({ ...REQUIRED, CIRCLE_DURATION_OPTIONS: value })).toThrow(
        /CIRCLE_DURATION_OPTIONS/,
      );
    });
  });
  describe('CIRCLE_TURNS_MIN y CIRCLE_TURNS_MAX (COPAYNI-125)', () => {
    it('sin configurar, rige la lista cerrada: es lo que hay hoy en producción', () => {
      const env = validateEnvironment(REQUIRED);
      expect(env.CIRCLE_TURNS_MIN).toBeUndefined();
      expect(env.CIRCLE_TURNS_MAX).toBeUndefined();
      expect(env.CIRCLE_DURATION_OPTIONS).toEqual([6, 10, 12]);
    });

    it('acepta el rango completo', () => {
      const env = validateEnvironment({
        ...REQUIRED,
        CIRCLE_TURNS_MIN: '2',
        CIRCLE_TURNS_MAX: '12',
      });
      expect([env.CIRCLE_TURNS_MIN, env.CIRCLE_TURNS_MAX]).toEqual([2, 12]);
    });

    it('no arranca con un máximo por encima del tope decidido (COPAYNI-101)', () => {
      // 12 turnos en las tres cadencias; 13 no se configura por variable de entorno.
      expect(() =>
        validateEnvironment({ ...REQUIRED, CIRCLE_TURNS_MIN: '2', CIRCLE_TURNS_MAX: '13' }),
      ).toThrow(/CIRCLE_TURNS_MAX/);
    });

    it.each([
      ['solo el mínimo', { CIRCLE_TURNS_MIN: '2' }],
      ['solo el máximo', { CIRCLE_TURNS_MAX: '12' }],
    ])('no arranca con %s: no se adivina el otro extremo', (_case, override) => {
      expect(() => validateEnvironment({ ...REQUIRED, ...override })).toThrow(
        /CIRCLE_TURNS_MIN y CIRCLE_TURNS_MAX/,
      );
    });

    it('no arranca con el máximo bajo el mínimo', () => {
      expect(() =>
        validateEnvironment({ ...REQUIRED, CIRCLE_TURNS_MIN: '12', CIRCLE_TURNS_MAX: '6' }),
      ).toThrow(/CIRCLE_TURNS_MAX/);
    });

    it.each([
      ['un mínimo de un turno', { CIRCLE_TURNS_MIN: '1', CIRCLE_TURNS_MAX: '12' }],
      ['un máximo sobre el tope del dominio', { CIRCLE_TURNS_MIN: '2', CIRCLE_TURNS_MAX: '25' }],
      ['un rango no entero', { CIRCLE_TURNS_MIN: '2.5', CIRCLE_TURNS_MAX: '12' }],
    ])('rechaza %s', (_case, override) => {
      expect(() => validateEnvironment({ ...REQUIRED, ...override })).toThrow(/CIRCLE_TURNS/);
    });
  });

  /**
   * Los cuatro umbrales de la puerta de originar (COPAYNI-153, COPAYNI-163).
   *
   * El criterio pedía que se leyeran de configuración **y** que el arranque rechazara valores
   * imposibles. Lo primero lo prueba el dominio; esto es lo segundo: sin estas pruebas los rangos
   * son decoradores que nadie ha visto fallar, y un umbral absurdo —60 juntas terminadas, o un
   * número negativo de expulsiones— arrancaría y cerraría el producto entero en silencio.
   */
  describe('la puerta de originar (COPAYNI-153, COPAYNI-163)', () => {
    it('sin configurar, rigen los umbrales decididos por el PO', () => {
      const env = validateEnvironment(REQUIRED);
      expect(env).toMatchObject({
        ORIGINATE_MIN_PAID_INSTALLMENTS: 6,
        ORIGINATE_MIN_COMPLETED_CIRCLES: 1,
        // La privada no pide junta terminada y ninguna de las dos tolera una expulsión.
        ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES: 0,
        ORIGINATE_MAX_EXPULSIONS: 0,
      });
    });

    it('con los cuatro en cero la puerta queda abierta, que es la configuración de lanzamiento', () => {
      // Apagar la puerta tiene que ser un cambio de configuración y no de código: es lo que se
      // haría para arrancar el pool sin historial de nadie.
      const env = validateEnvironment({
        ...REQUIRED,
        ORIGINATE_MIN_PAID_INSTALLMENTS: '0',
        ORIGINATE_MIN_COMPLETED_CIRCLES: '0',
        ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES: '0',
        ORIGINATE_MAX_EXPULSIONS: '0',
      });
      expect(env.ORIGINATE_MIN_PAID_INSTALLMENTS).toBe(0);
      expect(env.ORIGINATE_MIN_COMPLETED_CIRCLES).toBe(0);
    });

    it.each([
      ['cuotas negativas', { ORIGINATE_MIN_PAID_INSTALLMENTS: '-1' }],
      ['más cuotas que las que caben en cinco años', { ORIGINATE_MIN_PAID_INSTALLMENTS: '61' }],
      ['un umbral de cuotas no entero', { ORIGINATE_MIN_PAID_INSTALLMENTS: '6.5' }],
      [
        'más juntas terminadas que turnos tiene la más larga',
        {
          ORIGINATE_MIN_COMPLETED_CIRCLES: '13',
        },
      ],
      ['juntas terminadas negativas', { ORIGINATE_MIN_COMPLETED_CIRCLES: '-1' }],
      [
        'un umbral privado fuera de rango',
        {
          ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES: '13',
        },
      ],
      ['expulsiones negativas', { ORIGINATE_MAX_EXPULSIONS: '-1' }],
      ['más expulsiones toleradas que el tope', { ORIGINATE_MAX_EXPULSIONS: '13' }],
    ])('no arranca con %s', (_case, override) => {
      expect(() => validateEnvironment({ ...REQUIRED, ...override })).toThrow(/ORIGINATE_/);
    });
  });

  describe('CIRCLE_CADENCES_ENABLED (COPAYNI-121)', () => {
    it('por defecto solo habilita la mensual, que es como se comportaba antes de la épica', () => {
      expect(validateEnvironment(REQUIRED).CIRCLE_CADENCES_ENABLED).toEqual(['monthly']);
    });

    it('habilita las que se indiquen, y solo esas', () => {
      expect(
        validateEnvironment({ ...REQUIRED, CIRCLE_CADENCES_ENABLED: ' monthly ' })
          .CIRCLE_CADENCES_ENABLED,
      ).toEqual(['monthly']);
      // Habilitar otra exige su plantilla de contrato aprobada (COPAYNI-119). Las tres la
      // tienen desde el 28/11/2026, sobre base provisional del PO.
      expect(
        validateEnvironment({ ...REQUIRED, CIRCLE_CADENCES_ENABLED: 'monthly, weekly' })
          .CIRCLE_CADENCES_ENABLED,
      ).toEqual(['monthly', 'weekly']);
    });

    it('no arranca si se deshabilita la mensual: es la de todos los círculos que existen', () => {
      expect(() =>
        validateEnvironment({ ...REQUIRED, CIRCLE_CADENCES_ENABLED: 'weekly,biweekly' }),
      ).toThrow(/CIRCLE_CADENCES_ENABLED: monthly no se puede deshabilitar/);
    });

    it.each([
      ['desconocida', 'monthly,diaria'],
      ['vacía', ''],
      ['con repetidos', 'monthly,monthly'],
    ])('no arranca con una lista %s en lugar de ignorarla', (_case, value) => {
      expect(() => validateEnvironment({ ...REQUIRED, CIRCLE_CADENCES_ENABLED: value })).toThrow(
        /CIRCLE_CADENCES_ENABLED/,
      );
    });
  });

  describe('morosidad por cadencia (COPAYNI-111)', () => {
    const weekly = {
      ...REQUIRED,
      CIRCLE_CADENCES_ENABLED: 'monthly,weekly',
    };

    it('la mensual sigue tomando los valores de siempre', () => {
      const env = validateEnvironment(REQUIRED);
      expect(env.DELINQUENCY_GRACE_DAYS).toBe(3);
      expect(env.LATE_FEE_BPS).toBe(300);
      // Y las demás cadencias traen los valores que decidió COPAYNI-102, que no tocan la mensual.
      expect(env.DELINQUENCY_GRACE_DAYS_BY_CADENCE).toEqual(['biweekly:2', 'weekly:1']);
      expect(env.LATE_FEE_BPS_BY_CADENCE).toEqual(['biweekly:140', 'weekly:70']);
    });

    it('no arranca si una cadencia habilitada no tiene gracia ni mora propias', () => {
      // No caen en los valores de la mensual en silencio: están calibrados para 30 días. Los de
      // COPAYNI-102 vienen por defecto, así que el caso es una configuración que los reemplaza.
      expect(() =>
        validateEnvironment({ ...weekly, DELINQUENCY_GRACE_DAYS_BY_CADENCE: 'biweekly:2' }),
      ).toThrow(/DELINQUENCY_GRACE_DAYS_BY_CADENCE: falta weekly/);
      expect(() =>
        validateEnvironment({ ...weekly, LATE_FEE_BPS_BY_CADENCE: 'biweekly:140' }),
      ).toThrow(/LATE_FEE_BPS_BY_CADENCE: falta weekly/);
    });

    it('no arranca si la gracia no cabe en el ciclo de su cadencia', () => {
      expect(() =>
        validateEnvironment({
          ...weekly,
          DELINQUENCY_GRACE_DAYS_BY_CADENCE: 'weekly:7',
          LATE_FEE_BPS_BY_CADENCE: 'weekly:150',
        }),
      ).toThrow(/weekly tiene 7 días de gracia y su ciclo dura 7/);
    });

    it('acepta los valores que se configuren para cada cadencia', () => {
      // Sin habilitar la semanal, que todavía no tiene plantilla aprobada (COPAYNI-119).
      const env = validateEnvironment({
        ...REQUIRED,
        DELINQUENCY_GRACE_DAYS_BY_CADENCE: 'weekly:1',
        LATE_FEE_BPS_BY_CADENCE: 'weekly:150',
      });

      expect(env.DELINQUENCY_GRACE_DAYS_BY_CADENCE).toEqual(['weekly:1']);
      expect(env.LATE_FEE_BPS_BY_CADENCE).toEqual(['weekly:150']);
    });

    it.each([
      ['una cadencia desconocida', 'trimestral:3'],
      ['una entrada sin valor', 'weekly'],
      ['repetidos', 'weekly:1,weekly:1'],
    ])('rechaza %s en la lista', (_case, value) => {
      expect(() =>
        validateEnvironment({ ...REQUIRED, DELINQUENCY_GRACE_DAYS_BY_CADENCE: value }),
      ).toThrow(/DELINQUENCY_GRACE_DAYS_BY_CADENCE/);
    });
  });

  describe('base de datos', () => {
    it('aplica los valores por defecto de puerto, TLS y pool', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        DB_PORT: 5432,
        DB_SSL: false,
        DB_POOL_MAX: 10,
      });
    });

    it.each(['DB_HOST', 'DB_NAME', 'DB_USERNAME', 'DB_PASSWORD'])('exige %s', (key) => {
      expect(() => validateEnvironment({ ...REQUIRED, [key]: '' })).toThrow(new RegExp(key));
    });

    it('nunca incluye la contraseña en el mensaje de error', () => {
      expect(() => validateEnvironment({ ...REQUIRED, DB_PORT: 'x' })).not.toThrow(/secreto/);
    });
  });
  describe('autenticación', () => {
    const PRODUCTION = {
      ...REQUIRED,
      NODE_ENV: 'production',
      KYC_PROVIDER: 'manual',
      // Tope de lanzamiento: con revisión manual de documentos no se admite un payout mayor (P4).
      JOIN_PAYOUT_MAX: '600000',
      DOCUMENT_STORAGE: 's3',
      DOCUMENTS_BUCKET: 'ayni-prd-documents',
      JWT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
      OTP_PEPPER: 'p'.repeat(32),
      FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
      // El aviso al celular debe elegir proveedor: el doble solo vale en desarrollo (COPAYNI-85).
      PUSH_PROVIDER: 'expo',
    };

    it('fuera de production no exige la clave JWT ni el secreto de los OTP', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        JWT_KEY_ID: 'ayni-1',
        ACCESS_TOKEN_TTL_SECONDS: 900,
        REFRESH_TOKEN_TTL_DAYS: 30,
        OTP_CODE_TTL_SECONDS: 300,
        OTP_RESEND_COOLDOWN_SECONDS: 30,
        OTP_MAX_ATTEMPTS: 5,
      });
    });

    it('en production los exige', () => {
      expect(() => validateEnvironment(PRODUCTION)).not.toThrow();
      // Sin proveedor de KYC (COPAYNI-42) el simulado aprobaría cualquier documento.
      expect(() => validateEnvironment({ ...PRODUCTION, KYC_PROVIDER: 'simulated' })).toThrow(
        /KYC_PROVIDER: simulated no se admite/,
      );
      expect(() => validateEnvironment({ ...PRODUCTION, DOCUMENT_STORAGE: 'simulated' })).toThrow(
        /DOCUMENT_STORAGE: simulated no se admite/,
      );
      expect(() => validateEnvironment({ ...PRODUCTION, DOCUMENTS_BUCKET: undefined })).toThrow(
        /DOCUMENTS_BUCKET/,
      );
      expect(() => validateEnvironment({ ...PRODUCTION, DOCUMENTS_S3_ENDPOINT: 'floci' })).toThrow(
        /DOCUMENTS_S3_ENDPOINT/,
      );
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        DOCUMENT_STORAGE: 'simulated',
        AWS_REGION: 'us-east-1',
        KYC_PROVIDER: 'simulated',
        KYC_SIMULATED_RESULT: 'approved',
        DOCUMENT_UPLOAD_URL_TTL_SECONDS: 300,
        PAYIN_LIMIT_INCOME_SHARE_BPS: 3000,
      });
      expect(() => validateEnvironment({ ...PRODUCTION, JWT_PRIVATE_KEY: undefined })).toThrow(
        /JWT_PRIVATE_KEY/,
      );
      expect(() => validateEnvironment({ ...PRODUCTION, OTP_PEPPER: 'corto' })).toThrow(
        /OTP_PEPPER/,
      );
      // El cifrado del CCI (COPAYNI-81) no admite una clave de desarrollo en production.
      expect(() => validateEnvironment({ ...PRODUCTION, FIELD_ENCRYPTION_KEY: undefined })).toThrow(
        /FIELD_ENCRYPTION_KEY/,
      );
      expect(() => validateEnvironment({ ...PRODUCTION, FIELD_ENCRYPTION_KEY: 'corta' })).toThrow(
        /FIELD_ENCRYPTION_KEY/,
      );
    });

    it('rechaza una clave que no es PEM', () => {
      expect(() => validateEnvironment({ ...REQUIRED, JWT_PRIVATE_KEY: 'clave' })).toThrow(
        /JWT_PRIVATE_KEY/,
      );
    });

    it('OTP_DEV_CODE tiene 4 dígitos y nunca se admite en production', () => {
      expect(validateEnvironment({ ...REQUIRED, OTP_DEV_CODE: '1234' }).OTP_DEV_CODE).toBe('1234');
      expect(() => validateEnvironment({ ...REQUIRED, OTP_DEV_CODE: '12' })).toThrow(
        /OTP_DEV_CODE/,
      );
      expect(() => validateEnvironment({ ...PRODUCTION, OTP_DEV_CODE: '1234' })).toThrow(
        /OTP_DEV_CODE: no se admite en production/,
      );
    });

    it('el envío real del OTP es opcional y por canal (pending-scope T6)', () => {
      expect(validateEnvironment(REQUIRED).OTP_DELIVERY).toBe('none');
      expect(
        validateEnvironment({
          ...REQUIRED,
          OTP_DELIVERY: 'aws',
          OTP_EMAIL_FROM: 'Ayni <no-reply@ayni.pe>',
          OTP_SES_CONFIGURATION_SET: 'ayni-prd-otp',
        }),
      ).toMatchObject({ OTP_DELIVERY: 'aws', OTP_EMAIL_FROM: 'Ayni <no-reply@ayni.pe>' });
      expect(
        validateEnvironment({
          ...PRODUCTION,
          OTP_DELIVERY: 'aws',
          OTP_SMS_ORIGINATION_IDENTITY:
            'arn:aws:sms-voice:us-east-1:111122223333:phone-number/phone-abc123',
        }).OTP_SMS_ORIGINATION_IDENTITY,
      ).toMatch(/^arn:aws:sms-voice/);
    });

    it('rechaza el envío real sin ningún canal, con el código fijo o con datos inválidos', () => {
      expect(() => validateEnvironment({ ...REQUIRED, OTP_DELIVERY: 'aws' })).toThrow(
        /OTP_DELIVERY: aws requiere OTP_EMAIL_FROM/,
      );
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          OTP_DELIVERY: 'aws',
          OTP_EMAIL_FROM: 'no-reply@ayni.pe',
          OTP_DEV_CODE: '1234',
        }),
      ).toThrow(/OTP_DEV_CODE: no se admite con OTP_DELIVERY=aws/);
      expect(() => validateEnvironment({ ...REQUIRED, OTP_DELIVERY: 'sns' })).toThrow(
        /OTP_DELIVERY/,
      );
      for (const from of ['no-es-un-email', 'Ayni <no-reply@ayni.pe', 'a@b.pe\r\nBcc: x@y.pe']) {
        expect(() => validateEnvironment({ ...REQUIRED, OTP_EMAIL_FROM: from })).toThrow(
          /OTP_EMAIL_FROM/,
        );
      }
      expect(() =>
        validateEnvironment({ ...REQUIRED, OTP_SMS_ORIGINATION_IDENTITY: 'phone abc' }),
      ).toThrow(/OTP_SMS_ORIGINATION_IDENTITY/);
    });

    it('el SMS por Infobip exige sus tres datos y el proveedor declarado (COPAYNI-200)', () => {
      const BASE_URL = 'https://ejemplo.api.infobip.com';
      const API_KEY = 'clave-de-prueba-con-mas-de-32-caracteres';
      const infobip = {
        OTP_DELIVERY: 'aws',
        OTP_SMS_PROVIDER: 'infobip',
        OTP_INFOBIP_BASE_URL: BASE_URL,
        OTP_INFOBIP_API_KEY: API_KEY,
        OTP_INFOBIP_SENDER: 'Ayni',
      };

      // Por defecto, AWS: actualizar no le cambia el proveedor a nadie.
      expect(validateEnvironment(REQUIRED).OTP_SMS_PROVIDER).toBe('aws');
      // Con Infobip el SMS basta como canal: no hace falta la identidad de AWS ni el email.
      expect(validateEnvironment({ ...REQUIRED, ...infobip })).toMatchObject({
        OTP_SMS_PROVIDER: 'infobip',
        OTP_INFOBIP_BASE_URL: BASE_URL,
      });

      // Dos de los tres datos: el canal arrancaría apagado sin que nada lo explicara.
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          OTP_DELIVERY: 'aws',
          OTP_SMS_PROVIDER: 'infobip',
          OTP_INFOBIP_BASE_URL: BASE_URL,
          OTP_INFOBIP_SENDER: 'Ayni',
        }),
      ).toThrow(/OTP_SMS_PROVIDER: infobip requiere OTP_INFOBIP_API_KEY/);

      // Configurar Infobip y olvidar el proveedor manda el SMS por otro sitio, o a ningún sitio.
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          OTP_DELIVERY: 'aws',
          OTP_EMAIL_FROM: 'no-reply@ayni.pe',
          OTP_INFOBIP_BASE_URL: BASE_URL,
        }),
      ).toThrow(/OTP_INFOBIP_BASE_URL: sobra sin OTP_SMS_PROVIDER=infobip/);

      // Con el proveedor en Infobip, la identidad de AWS ya no cuenta como canal de SMS.
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          OTP_DELIVERY: 'aws',
          OTP_SMS_PROVIDER: 'infobip',
          OTP_SMS_ORIGINATION_IDENTITY:
            'arn:aws:sms-voice:us-east-1:111122223333:phone-number/phone-abc123',
        }),
      ).toThrow(/OTP_DELIVERY: aws requiere/);

      // La Base URL es la de la cuenta y va por https.
      for (const url of ['http://ejemplo.api.infobip.com', 'ejemplo.api.infobip.com']) {
        expect(() =>
          validateEnvironment({ ...REQUIRED, ...infobip, OTP_INFOBIP_BASE_URL: url }),
        ).toThrow(/OTP_INFOBIP_BASE_URL/);
      }
      expect(() =>
        validateEnvironment({ ...REQUIRED, ...infobip, OTP_INFOBIP_SENDER: 'Ayni Perú!' }),
      ).toThrow(/OTP_INFOBIP_SENDER/);
    });

    it('el aviso al celular exige proveedor real en production (COPAYNI-85)', () => {
      // En desarrollo el doble es el valor por defecto: no hace falta un proyecto de Expo.
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        PUSH_PROVIDER: 'fake',
        PUSH_MAX_AGE_HOURS: 12,
        PUSH_MAX_ATTEMPTS: 3,
      });
      expect(() => validateEnvironment({ ...PRODUCTION, PUSH_PROVIDER: 'fake' })).toThrow(
        /PUSH_PROVIDER: fake no se admite en production/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, PUSH_PROVIDER: 'firebase' })).toThrow(
        /PUSH_PROVIDER/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, PUSH_MAX_AGE_HOURS: '0' })).toThrow(
        /PUSH_MAX_AGE_HOURS/,
      );
    });

    it('los pagos simulados del ciclo mensual nunca se admiten en production (COPAYNI-56)', () => {
      expect(validateEnvironment({ ...REQUIRED, CIRCLE_PAYMENTS_ADAPTER: 'fake' })).toMatchObject({
        CIRCLE_PAYMENTS_ADAPTER: 'fake',
        CIRCLE_INSTALLMENT_DUE_DAY: 1,
      });
      expect(validateEnvironment(PRODUCTION).CIRCLE_PAYMENTS_ADAPTER).toBeUndefined();
      expect(() => validateEnvironment({ ...PRODUCTION, CIRCLE_PAYMENTS_ADAPTER: 'fake' })).toThrow(
        /CIRCLE_PAYMENTS_ADAPTER: fake no se admite en production/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, CIRCLE_PAYMENTS_ADAPTER: 'stripe' })).toThrow(
        /CIRCLE_PAYMENTS_ADAPTER/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, CIRCLE_INSTALLMENT_DUE_DAY: '29' })).toThrow(
        /CIRCLE_INSTALLMENT_DUE_DAY/,
      );
    });

    it('trae las reglas de impago del PO y no admite una penalidad de devolución menor a 5 % (COPAYNI-57)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        DELINQUENCY_GRACE_DAYS: 3,
        LATE_FEE_BPS: 300,
        EXPULSION_REFUND_PENALTY_BPS: 500,
      });
      expect(() =>
        validateEnvironment({ ...REQUIRED, EXPULSION_REFUND_PENALTY_BPS: '499' }),
      ).toThrow(/EXPULSION_REFUND_PENALTY_BPS/);
      expect(() => validateEnvironment({ ...REQUIRED, LATE_FEE_BPS: '10001' })).toThrow(
        /LATE_FEE_BPS/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, DELINQUENCY_GRACE_DAYS: '-1' })).toThrow(
        /DELINQUENCY_GRACE_DAYS/,
      );
    });

    it('trae los valores propuestos del fondo de garantía (COPAYNI-58)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        GUARANTEE_FUND_FEE_SHARE_BPS: 5000,
        GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE: 2,
      });
      expect(() =>
        validateEnvironment({ ...REQUIRED, GUARANTEE_FUND_FEE_SHARE_BPS: '10001' }),
      ).toThrow(/GUARANTEE_FUND_FEE_SHARE_BPS/);
      expect(() =>
        validateEnvironment({ ...REQUIRED, GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE: '13' }),
      ).toThrow(/GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE/);
    });

    it('en production, un payout alto exige verificación biométrica (pending-scope §3.2, P4)', () => {
      const HIGH = { ...PRODUCTION, JOIN_PAYOUT_MAX: '12000000' };
      expect(() => validateEnvironment(HIGH)).toThrow(/JOIN_PAYOUT_MAX[\s\S]*verificaid/);
      expect(
        validateEnvironment({
          ...HIGH,
          KYC_PROVIDER: 'verificaid',
          VERIFICAID_API_TOKEN: 't'.repeat(32),
          VERIFICAID_WEBHOOK_TOKEN: 'w'.repeat(32),
        }).JOIN_PAYOUT_MAX,
      ).toBe(12_000_000);
      // Fuera de production el tope no se restringe: los tests usan el círculo de 30.000 PEN.
      expect(() => validateEnvironment({ ...REQUIRED, JOIN_PAYOUT_MAX: '12000000' })).not.toThrow();
    });

    it('trae los valores propuestos de la regla de confianza y la retención (COPAYNI-60)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        TRUST_FASTEST_MIN_COMPLETED_CIRCLES: 0,
        // 60 días de cobertura son las 2 cuotas que se retenían antes en una junta mensual
        // (COPAYNI-112), con el tope del 25 % del pozo que decidió COPAYNI-102.
        PAYOUT_RETENTION_COVERAGE_DAYS: 60,
        PAYOUT_RETENTION_MAX_POT_BPS: 2_500,
      });
      expect(() =>
        validateEnvironment({ ...REQUIRED, PAYOUT_RETENTION_COVERAGE_DAYS: '400' }),
      ).toThrow(/PAYOUT_RETENTION_COVERAGE_DAYS/);
      expect(() =>
        validateEnvironment({ ...REQUIRED, PAYOUT_RETENTION_MAX_POT_BPS: '10001' }),
      ).toThrow(/PAYOUT_RETENTION_MAX_POT_BPS/);
      expect(() =>
        validateEnvironment({ ...REQUIRED, TRUST_FASTEST_MIN_COMPLETED_CIRCLES: '-1' }),
      ).toThrow(/TRUST_FASTEST_MIN_COMPLETED_CIRCLES/);
    });

    it('Mercado Pago exige su access token y su clave de webhooks (COPAYNI-34)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        MERCADOPAGO_API_URL: 'https://api.mercadopago.com',
        MERCADOPAGO_TIMEOUT_MS: 10000,
      });
      expect(() => validateEnvironment({ ...REQUIRED, PAYMENT_GATEWAY: 'mercadopago' })).toThrow(
        /MERCADOPAGO_ACCESS_TOKEN[\s\S]*MERCADOPAGO_WEBHOOK_SECRET/,
      );
      expect(
        validateEnvironment({
          ...REQUIRED,
          PAYMENT_GATEWAY: 'mercadopago',
          MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-x',
          MERCADOPAGO_WEBHOOK_SECRET: 's',
        }).PAYMENT_GATEWAY,
      ).toBe('mercadopago');
      expect(() => validateEnvironment({ ...REQUIRED, PAYMENT_GATEWAY: 'stripe' })).toThrow(
        /PAYMENT_GATEWAY/,
      );
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          NODE_ENV: 'production',
          PAYMENT_GATEWAY: 'fake',
          // El resto de production ya es válido, para que el error sea solo el de la pasarela.
          PUSH_PROVIDER: 'expo',
        }),
      ).toThrow(/PAYMENT_GATEWAY: fake no se admite/);
    });

    it('VerificaID exige su token de API y el del webhook (COPAYNI-42)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        VERIFICAID_API_URL: 'https://sandbox-api.verifica.id',
        VERIFICAID_CALLBACK_URL: 'ayni://identity-verification',
        VERIFICAID_TIMEOUT_MS: 10000,
        IDENTITY_CONSENT_VERSION: '2026-11',
        IDENTITY_MAX_REJECTED_ATTEMPTS: 3,
        IDENTITY_SESSION_TTL_HOURS: 24,
      });
      expect(() => validateEnvironment({ ...REQUIRED, KYC_PROVIDER: 'verificaid' })).toThrow(
        /VERIFICAID_API_TOKEN[\s\S]*VERIFICAID_WEBHOOK_TOKEN/,
      );
      const verificaId = {
        ...REQUIRED,
        KYC_PROVIDER: 'verificaid',
        VERIFICAID_API_TOKEN: 'jwt',
        VERIFICAID_WEBHOOK_TOKEN: 'w'.repeat(32),
      };
      expect(validateEnvironment(verificaId).KYC_PROVIDER).toBe('verificaid');
      expect(() =>
        validateEnvironment({ ...verificaId, VERIFICAID_WEBHOOK_TOKEN: 'corto' }),
      ).toThrow(/VERIFICAID_WEBHOOK_TOKEN/);
    });

    it('pide una autenticación reciente del personal para pausar (COPAYNI-61)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        STAFF_STEP_UP_MAX_AGE_SECONDS: 300,
      });
      expect(() =>
        validateEnvironment({ ...REQUIRED, STAFF_STEP_UP_MAX_AGE_SECONDS: '30' }),
      ).toThrow(/STAFF_STEP_UP_MAX_AGE_SECONDS/);
    });
  });

  describe('métodos de cobro', () => {
    it('trae los métodos de Perú por defecto (COPAYNI-95)', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        PAYOUT_METHODS: ['bank_account', 'wallet'],
        PAYOUT_METHODS_UNAVAILABLE: [],
        PAYOUT_METHODS_NO_CHARGE: ['bank_account', 'wallet'],
      });
    });

    it('rechaza métodos desconocidos', () => {
      expect(() => validateEnvironment({ ...REQUIRED, PAYOUT_METHODS: 'cheque' })).toThrow(
        /PAYOUT_METHODS/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, PAYOUT_METHODS: '' })).toThrow(
        /PAYOUT_METHODS/,
      );
    });
  });

  describe('elegibilidad para unirse', () => {
    it('por defecto asume el National ID y no limita el pay-in mensual', () => {
      expect(validateEnvironment({ ...REQUIRED })).toMatchObject({
        JOIN_IDENTITY_CHECK: 'assume_verified',
        JOIN_MONTHLY_PAYIN_LIMIT: 0,
      });
      expect(
        validateEnvironment({
          ...REQUIRED,
          JOIN_IDENTITY_CHECK: 'assume_unverified',
          JOIN_MONTHLY_PAYIN_LIMIT: '500000',
        }),
      ).toMatchObject({
        JOIN_IDENTITY_CHECK: 'assume_unverified',
        JOIN_MONTHLY_PAYIN_LIMIT: 500_000,
      });
    });

    it('rechaza valores fuera del contrato', () => {
      expect(() => validateEnvironment({ ...REQUIRED, JOIN_IDENTITY_CHECK: 'kyc' })).toThrow(
        /JOIN_IDENTITY_CHECK/,
      );
      expect(() => validateEnvironment({ ...REQUIRED, JOIN_MONTHLY_PAYIN_LIMIT: '-1' })).toThrow(
        /JOIN_MONTHLY_PAYIN_LIMIT/,
      );
    });
  });

  describe('usuario de aplicación de la base (COPAYNI-12)', () => {
    it('sin DB_APP_USERNAME no exige contraseña: el runner no toca roles', () => {
      const env = validateEnvironment({ ...REQUIRED });

      expect(env.DB_APP_USERNAME).toBeUndefined();
      expect(env.DB_APP_PASSWORD).toBeUndefined();
    });

    it('con usuario exige una contraseña de al menos 16 caracteres', () => {
      expect(() =>
        validateEnvironment({ ...REQUIRED, DB_APP_USERNAME: 'ayni_app', DB_APP_PASSWORD: 'corta' }),
      ).toThrow('DB_APP_PASSWORD');
    });

    it('rechaza un usuario que no sea un identificador PostgreSQL', () => {
      expect(() =>
        validateEnvironment({
          ...REQUIRED,
          DB_APP_USERNAME: 'App"; DROP TABLE users',
          DB_APP_PASSWORD: 'una-contrasena-bien-larga',
        }),
      ).toThrow('DB_APP_USERNAME');
    });

    it('acepta el par completo', () => {
      const env = validateEnvironment({
        ...REQUIRED,
        DB_APP_USERNAME: 'ayni_app',
        DB_APP_PASSWORD: 'una-contrasena-bien-larga',
      });

      expect(env.DB_APP_USERNAME).toBe('ayni_app');
    });

    it('acepta la ruta del bundle de CA que trae la imagen', () => {
      const env = validateEnvironment({
        ...REQUIRED,
        DB_SSL: 'true',
        DB_SSL_CA_FILE: '/app/certs/rds-ca.pem',
      });

      expect(env).toMatchObject({ DB_SSL: true, DB_SSL_CA_FILE: '/app/certs/rds-ca.pem' });
    });
  });
});
