import { Logger } from '@nestjs/common';

import { type StoredCycle } from '@src/modules/circles/application/ports/circle-cycle-repository.port';
import {
  type ContributionsPort,
  type DisbursementsPort,
} from '@src/modules/circles/application/ports/cycle-payments.port';
import { AdvanceCircleCyclesUseCase } from '@src/modules/circles/application/use-cases/advance-circle-cycles.use-case';
import { type CollectionOutcome } from '@src/modules/circles/domain/entities/circle-cycle';
import { reducedTerms } from '@src/modules/circles/domain/services/start-approval';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import {
  BusinessParametersService,
  type ParameterEnvironment,
} from '@src/modules/parameters/application/business-parameters.service';
import { CurrenciesResolver } from '@src/modules/parameters/application/currencies-resolver';
import { CycleSettingsResolver } from '@src/modules/parameters/application/cycle-settings-resolver';
import { SlotPricingResolver } from '@src/modules/parameters/application/slot-pricing-resolver';
import {
  type ParameterVersion,
  type ParameterVersionsPort,
} from '@src/modules/parameters/application/ports';
import { canonicalText } from '@src/modules/parameters/domain/canonical';
import { validateEnvironment } from '@src/config/env.validation';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleCycleRepository } from '@test/support/in-memory-circle-cycle.repository';
import { frozenPrice } from '@test/support/join-circle.fixture';
import { TEST_ENV } from '@test/setup-env';

/**
 * El criterio de rendimiento de COPAYNI-133: «dado una corrida del motor de ciclo, el número de
 * consultas a la base por parámetro **no crece con el número de juntas**».
 *
 * Hacía falta medirlo **sobre el motor** y no sobre el puerto. La prueba que ya existía
 * —`business-parameters.spec.ts`, «la resolución cuesta una consulta, no una por lectura»— lee
 * veinte veces **en serie**, y en serie la caché siempre acierta. Lo que el motor hace es otra
 * cosa: resuelve un paquete entero con `Promise.all`, y lo repite por cada junta que arranca
 * reducida. Son los dos ejes que el criterio nombra, y ninguno estaba cubierto.
 *
 * Se arma el motor de verdad sobre los resolutores de verdad sobre el servicio de verdad, y lo
 * único falso es el repositorio de versiones, que cuenta las consultas. Sin versiones publicadas
 * cada lectura cae al entorno, así que lo que se mide es exactamente el tráfico que la caché evita.
 */
const TERMS = CircleTerms.create({
  payout: Money.of(600_000, 'PEN'),
  months: 6,
  startsOn: Period.of(2026, 11),
});
/** Cuántos quedan de los seis: la junta arranca reducida, que es la rama que **recotiza**. */
const STAYING = 4;
/** Lima es UTC-5: las 17:00 UTC son mediodía del día indicado. */
const at = (date: string) => new Date(`${date}T17:00:00Z`);

/** Cuenta las consultas. Devuelve el catálogo sin versiones: todo resuelve por el entorno. */
class CountingVersions implements ParameterVersionsPort {
  queries = 0;

  effectiveOn(): Promise<Map<string, ParameterVersion>> {
    this.queries += 1;
    return Promise.resolve(new Map<string, ParameterVersion>());
  }

  historyOf(): Promise<ParameterVersion[]> {
    return Promise.resolve([]);
  }

  publish(): Promise<void> {
    return Promise.resolve();
  }
}

/** Cobra siempre y no guarda nada: aquí no se mide el dinero, se miden las consultas. */
class SilentPayments implements ContributionsPort, DisbursementsPort {
  collect(): Promise<CollectionOutcome> {
    return Promise.resolve('paid');
  }

  disburse(): Promise<void> {
    return Promise.resolve();
  }

  refund(): Promise<void> {
    return Promise.resolve();
  }
}

/** `juntas` juntas, todas en aprobación y con todos sus miembros aceptando las condiciones. */
function setup(juntas: number) {
  const cycles = new InMemoryCircleCycleRepository();
  const approved = reducedTerms(TERMS, STAYING)!;
  for (let index = 0; index < juntas; index += 1) {
    const members: StoredCycle['members'] = Array.from({ length: STAYING }, (_, slot) => ({
      userId: `u-${index}-${slot + 1}`,
      position: slot + 1,
      price: frozenPrice(TERMS, slot + 1),
    }));
    cycles.add({
      circleId: `c-${index}`,
      terms: TERMS,
      state: 'approving',
      currentPeriod: null,
      members,
      installments: [],
      approval: {
        terms: approved,
        respondBy: LocalDate.parse('2026-10-20'),
        decisions: new Map(members.map(({ userId }) => [userId, 'accepted' as const])),
      },
    });
  }

  const versions = new CountingVersions();
  const environment = validateEnvironment({ ...TEST_ENV }) as unknown as Record<string, unknown>;
  const asParameters: ParameterEnvironment = {
    canonical: (key) => canonicalText(environment[key]),
    timeZone: 'America/Lima',
  };
  const clock = new TestClock(at('2026-10-15'));
  const parameters = new BusinessParametersService(versions, asParameters, clock);
  const payments = new SilentPayments();
  const useCase = new AdvanceCircleCyclesUseCase(
    cycles,
    new SlotPricingResolver(parameters),
    new CycleSettingsResolver(parameters),
    payments,
    payments,
    clock,
  );
  return { versions, run: () => useCase.execute() };
}

describe('Consultas de parámetros por corrida del motor (COPAYNI-133, criterio 5)', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('una corrida cuesta una consulta, aunque el paquete se resuelva en paralelo', async () => {
    /*
     * El motor abre la corrida resolviendo la configuración del ciclo, que son nueve claves con
     * `Promise.all`. Si la caché guarda el **valor** en vez de la **promesa**, las nueve entran
     * antes de que la primera vuelva, ninguna encuentra nada cacheado y se pagan nueve consultas
     * por una.
     */
    const { versions, run } = setup(1);

    await run();

    expect(versions.queries).toBe(1);
  });

  it('las monedas no añaden consultas al paquete que las acompaña (COPAYNI-167)', async () => {
    /*
     * Las monedas pasaron de construirse al arrancar a resolverse por vigencia, y entraron en los
     * `Promise.all` que los casos de uso ya hacían. El criterio del ticket es que el número de
     * consultas **no suba**: tres claves más en la misma foto tienen que seguir costando una, y
     * eso solo se cumple si la caché guarda la promesa y no el valor.
     */
    const versions = new CountingVersions();
    const environment = validateEnvironment({ ...TEST_ENV }) as unknown as Record<string, unknown>;
    const parameters = new BusinessParametersService(
      versions,
      { canonical: (key) => canonicalText(environment[key]), timeZone: 'America/Lima' },
      new TestClock(at('2026-10-15')),
    );

    await Promise.all([
      new CurrenciesResolver(parameters).current(),
      new CycleSettingsResolver(parameters).current(),
    ]);

    expect(versions.queries).toBe(1);
  });

  it('veinte juntas cuestan lo mismo que una', async () => {
    // El eje que nombra el criterio. Cada junta que arranca reducida pide las reglas de precio
    // vigentes, así que sin caché el coste sería lineal en el número de juntas.
    const one = setup(1);
    const twenty = setup(20);

    await one.run();
    await twenty.run();

    expect(twenty.versions.queries).toBe(one.versions.queries);
  });
});
