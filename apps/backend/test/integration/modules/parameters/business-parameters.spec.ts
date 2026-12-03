import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import {
  BusinessParametersService,
  type ParameterEnvironment,
} from '@src/modules/parameters/application/business-parameters.service';
import { canonicalText } from '@src/modules/parameters/domain/canonical';
import { PARAMETER_CATALOG } from '@src/modules/parameters/domain/catalog';
import { SqlParameterVersionsRepository } from '@src/modules/parameters/infrastructure/sql-parameter-versions.repository';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { TestClock } from '@test/support/create-test-app';
import { openTestDatabase } from '@test/support/test-database';
import { validateEnvironment } from '@src/config/env.validation';
import { TEST_ENV } from '@test/setup-env';

/**
 * Parámetros de negocio versionados contra PostgreSQL (COPAYNI-132 y 133).
 *
 * Lo que importa demostrar, en este orden:
 *
 * 1. Sin versiones publicadas, **cada lectura devuelve el entorno**. Es lo que permite desplegar
 *    la fase 4 sin encender nada, y lo que acota el riesgo de regresión a un cambio de forma.
 * 2. Con una versión vigente, devuelve la de la versión, y la vigencia futura no rige todavía.
 * 3. Las reglas duras las impone la base y no el código, así que valen para cualquier vía de
 *    escritura: nada retroactivo, nada editable, nadie se aprueba a sí mismo.
 * 4. La resolución cuesta **una consulta por corrida y no una por junta**, que es el criterio de
 *    rendimiento del issue.
 * 5. El catálogo sembrado y el del dominio no se separan.
 */
const LIMA = 'America/Lima';
/** Lima es UTC-5: las 17:00 UTC son mediodía del día indicado. */
const at = (date: string) => new Date(`${date}T17:00:00Z`);

/**
 * Las únicas dos claves del catálogo sin valor en el entorno, y lo están a propósito: el rango de
 * turnos es opcional y, si se pone, **sustituye** a `CIRCLE_DURATION_OPTIONS` (COPAYNI-125). Está
 * apagado desde la decisión del PO del 2026-12-02, porque con las once duraciones salían 141
 * cestas de emparejamiento en vez de 81. Las otras 51 resuelven idénticas por el puerto.
 */
const EXPECTED_UNCONFIGURED = ['CIRCLE_TURNS_MAX', 'CIRCLE_TURNS_MIN'];

describe('Parámetros de negocio versionados (COPAYNI-132 y 133)', () => {
  let dataSource: DataSource;
  let versions: SqlParameterVersionsRepository;

  /**
   * Las claves que «están configuradas» en estas pruebas. `ADMIN_FEE_BPS` queda fuera a
   * propósito: es la que demuestra qué pasa con un parámetro del catálogo que nadie configuró.
   */
  const CONFIGURED = new Set([
    'LATE_FEE_BPS',
    'EXPULSION_REFUND_PENALTY_BPS',
    'GUARANTEE_FUND_FEE_SHARE_BPS',
    'PAYIN_LIMIT_INCOME_SHARE_BPS',
  ]);
  const ENVIRONMENT: ParameterEnvironment = {
    canonical: (key) => (CONFIGURED.has(key) ? '300' : undefined),
    timeZone: LIMA,
  };

  beforeAll(async () => {
    dataSource = await openTestDatabase([]);
    versions = new SqlParameterVersionsRepository(dataSource);
  });

  afterAll(() => dataSource.destroy());

  /*
   * **Cada prueba usa su propia clave**, y no hay limpieza entre pruebas: la tabla es de solo
   * inserción a propósito, así que borrar lo sembrado es imposible por diseño. Compartir una clave
   * haría que el orden de las pruebas cambiara sus resultados.
   */

  const serviceAt = (date: string) =>
    new BusinessParametersService(versions, ENVIRONMENT, new TestClock(at(date)));

  /**
   * Publica sin pasar por el puerto, para poder sembrar una vigencia pasada: el trigger la
   * prohíbe al publicar, y aquí hace falta una junta de ayer para probar la resolución.
   */
  const seedVersion = (key: string, value: string, effectiveFrom: string) =>
    dataSource.query(
      `INSERT INTO business_parameter_versions
         (id, parameter_key, value, effective_from, proposed_by, approved_by, reason, published_at)
       VALUES ($1, $2, $3, $4::date, 'riesgo@ayni', 'super@ayni',
               'Motivo de prueba suficientemente largo', $4::timestamptz)`,
      [randomUUID(), key, value, effectiveFrom],
    );

  it('sin versiones publicadas devuelve el valor del entorno', async () => {
    const service = serviceAt('2026-12-10');

    await expect(service.integerOf('LATE_FEE_BPS')).resolves.toBe(300);
    await expect(service.sourceOf('LATE_FEE_BPS')).resolves.toMatchObject({
      source: 'environment',
      value: '300',
    });
  });

  it('con una versión vigente devuelve la de la versión, y la futura todavía no rige', async () => {
    const key = 'EXPULSION_REFUND_PENALTY_BPS';
    await seedVersion(key, '150', '2026-12-05');
    await seedVersion(key, '900', '2027-01-01');

    await expect(serviceAt('2026-12-10').integerOf(key)).resolves.toBe(150);
    // Antes de la vigencia manda el entorno, no la versión que todavía no rige.
    await expect(serviceAt('2026-12-04').integerOf(key)).resolves.toBe(300);
    await expect(serviceAt('2027-01-01').integerOf(key)).resolves.toBe(900);
  });

  it('la caché se invalida al publicar: la lectura siguiente ya trae el valor nuevo', async () => {
    const key = 'GUARANTEE_FUND_FEE_SHARE_BPS';
    const service = serviceAt('2026-12-10');
    await expect(service.integerOf(key)).resolves.toBe(300);

    await seedVersion(key, '150', '2026-12-05');
    // Sin invalidar sigue respondiendo lo cacheado: es lo que evita una consulta por lectura.
    await expect(service.integerOf(key)).resolves.toBe(300);

    service.invalidate();

    await expect(service.integerOf(key)).resolves.toBe(150);
  });

  it('la resolución cuesta una consulta, no una por lectura', async () => {
    const service = serviceAt('2026-12-10');
    const spy = jest.spyOn(versions, 'effectiveOn');

    for (let i = 0; i < 20; i += 1) await service.integerOf('PAYIN_LIMIT_INCOME_SHARE_BPS');

    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('una clave fuera del catálogo no se resuelve por aquí', async () => {
    // OTP, base de datos, JWT y CORS se quedan en el pipeline: no son reglas de negocio.
    for (const key of ['OTP_PEPPER', 'DB_PASSWORD', 'JWT_PRIVATE_KEY', 'CORS_ALLOWED_ORIGINS']) {
      await expect(serviceAt('2026-12-10').valueOf(key)).rejects.toThrow(
        expect.objectContaining({ code: 'UNKNOWN_BUSINESS_PARAMETER' }),
      );
    }
  });

  it('un parámetro del catálogo que nadie configuró falla en vez de inventar un valor', async () => {
    await expect(serviceAt('2026-12-10').valueOf('ADMIN_FEE_BPS')).rejects.toThrow(
      expect.objectContaining({ code: 'UNKNOWN_BUSINESS_PARAMETER' }),
    );
  });

  describe('lo que impone la base, no el código', () => {
    it('rechaza una vigencia anterior a la publicación', async () => {
      await expect(
        versions.publish({
          parameterKey: 'LATE_FEE_BPS',
          value: '200',
          effectiveFrom: LocalDate.parse('2020-01-01'),
          proposedBy: 'riesgo@ayni',
          approvedBy: 'super@ayni',
          reason: 'Motivo de prueba suficientemente largo',
        }),
      ).rejects.toThrow(/no puede regir antes de publicarse/);
    });

    it('rechaza dos versiones del mismo parámetro con la misma vigencia', async () => {
      await seedVersion('SLOT_MAX_FEE_BPS', '800', '2026-12-05');

      await expect(seedVersion('SLOT_MAX_FEE_BPS', '700', '2026-12-05')).rejects.toThrow(
        /uq_business_parameter_versions/,
      );
    });

    it('rechaza que la misma persona proponga y apruebe, y un motivo vacío', async () => {
      await expect(
        dataSource.query(
          `INSERT INTO business_parameter_versions
             (id, parameter_key, value, effective_from, proposed_by, approved_by, reason)
           VALUES ($1, 'LATE_FEE_BPS', '200', current_date, 'a@ayni', 'a@ayni', 'Motivo largo ok')`,
          [randomUUID()],
        ),
      ).rejects.toThrow(/ck_business_parameter_versions_approver/);
      await expect(
        dataSource.query(
          `INSERT INTO business_parameter_versions
             (id, parameter_key, value, effective_from, proposed_by, approved_by, reason)
           VALUES ($1, 'LATE_FEE_BPS', '200', current_date, 'a@ayni', 'b@ayni', '  ')`,
          [randomUUID()],
        ),
      ).rejects.toThrow(/ck_business_parameter_versions_reason/);
    });

    it('una versión publicada no se puede corregir ni borrar', async () => {
      await seedVersion('SLOT_MAX_DISCOUNT_BPS', '400', '2026-12-05');

      await expect(
        dataSource.query(
          `UPDATE business_parameter_versions SET value = '1'
            WHERE parameter_key = 'SLOT_MAX_DISCOUNT_BPS'`,
        ),
      ).rejects.toThrow(/solo de inserción/);
      await expect(
        dataSource.query(
          `DELETE FROM business_parameter_versions WHERE parameter_key = 'SLOT_MAX_DISCOUNT_BPS'`,
        ),
      ).rejects.toThrow(/solo de inserción/);
    });
  });

  it('COPAYNI-138: para todo el catálogo, el puerto devuelve lo mismo que el entorno', async () => {
    /*
     * La regresión que importa de COPAYNI-133: sin versiones publicadas, la vía nueva es
     * **valor por valor** idéntica a la de hoy. Las fórmulas ya las fija
     * `monthly-regression.spec.ts` (COPAYNI-122); lo que aquí se comprueba es que cambiar de
     * dónde sale el número no cambia el número, y para las 53 claves, no para una de muestra.
     *
     * La fecha es anterior a cualquier vigencia sembrada en este archivo, así que ninguna versión
     * rige y todo cae al entorno.
     */
    const env = validateEnvironment({ ...TEST_ENV }) as unknown as Record<string, unknown>;
    const real: ParameterEnvironment = {
      canonical: (key) => canonicalText(env[key]),
      timeZone: LIMA,
    };
    const service = new BusinessParametersService(versions, real, new TestClock(at('2026-12-01')));

    const unconfigured: string[] = [];
    for (const definition of PARAMETER_CATALOG) {
      const fromEnvironment = real.canonical(definition.key);
      if (fromEnvironment === undefined) {
        unconfigured.push(definition.key);
        continue;
      }
      const resolved = await service.sourceOf(definition.key);
      expect(resolved).toMatchObject({ value: fromEnvironment, source: 'environment' });
    }
    // Queda escrito qué claves del catálogo no tienen valor en el entorno de pruebas: si alguna
    // más se cae de la configuración validada, esta lista lo dice en vez de pasarlo por alto.
    expect(unconfigured.sort()).toEqual(EXPECTED_UNCONFIGURED);
  });

  it('el catálogo sembrado y el del dominio no se separan', async () => {
    // La migración repite la clasificación para no depender del dominio y seguir siendo
    // replayable. Esta prueba es lo que impide que las dos copias diverjan en silencio.
    const rows = await dataSource.query<
      { key: string; retroactivity_group: string; value_type: string; editable: boolean }[]
    >(
      'SELECT key, retroactivity_group, value_type, editable FROM business_parameters ORDER BY key',
    );
    const seeded = new Map(rows.map((row) => [row.key, row]));

    expect(rows).toHaveLength(PARAMETER_CATALOG.length);
    for (const definition of PARAMETER_CATALOG) {
      expect(seeded.get(definition.key)).toMatchObject({
        retroactivity_group: definition.group,
        value_type: definition.type,
        editable: definition.editable,
      });
    }
  });
});
