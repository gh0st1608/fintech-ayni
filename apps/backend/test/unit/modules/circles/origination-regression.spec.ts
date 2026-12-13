import { Logger } from '@nestjs/common';

import { GetAvailableSlotsUseCase } from '@src/modules/circles/application/use-cases/get-available-slots.use-case';
import { GetInstallmentOptionsUseCase } from '@src/modules/circles/application/use-cases/get-installment-options.use-case';
import { ListRecommendedCirclesUseCase } from '@src/modules/circles/application/use-cases/list-recommended-circles.use-case';
import { Circle, type Membership } from '@src/modules/circles/domain/entities/circle';
import { JoinConfig } from '@src/modules/circles/domain/entities/join-config';
import { MonthlyLimitExceededError } from '@src/modules/circles/domain/services/join-eligibility';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { PayoutRange } from '@src/modules/circles/domain/value-objects/payout-range';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleQueueRepository } from '@test/support/in-memory-circle-queue.repository';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import {
  assignmentResolver,
  createCircleQueueUseCase,
  createJoinCircleUseCase,
  currenciesResolver,
  cycleSettingsResolver,
  ELIGIBLE,
  joinConfigsFor,
  JOIN_NOW,
  pricingResolver,
  recommendationsResolver,
  TEST_CURRENCIES,
  TEST_DUE_DAY,
  TEST_JOIN_CONFIG,
  TEST_PRICING,
  TEST_TERMS_VERSION,
  historyWith,
  trustResolver,
} from '@test/support/join-circle.fixture';

/**
 * Regresión de la originación (COPAYNI-159).
 *
 * La épica COPAYNI-150 toca el camino central del producto —cómo se elige o se crea la junta a la
 * que entra una persona— con cinco cambios que se solapan: originar como acto declarado
 * (COPAYNI-152), el perfil que lo habilita (COPAYNI-153), las alternativas de monto
 * (COPAYNI-125/161), el tope por cesta (COPAYNI-156) y la cola (COPAYNI-157). Cada uno puede
 * desplazar el resultado del emparejamiento sin que ninguna prueba concreta lo note.
 *
 * Es el mismo guardián que `monthly-regression.spec.ts` puso para las cadencias (COPAYNI-122) y
 * se lee igual: cada valor esperado se recalcula aquí con la **expresión de entonces**, citada en
 * su comentario, en lugar de copiar un número.
 *
 * La referencia es la configuración con la que corre el producto, que es la del fixture
 * compartido: emparejamiento exacto (`CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS=0`), modo `immediate`
 * —la cola existe y nadie llega a ella—, `fill_oldest` y un mes de desfase. Con otra
 * configuración el comportamiento **sí** cambia, y eso es lo que cada ticket prueba por su lado;
 * lo que se fija aquí es que no cambió sin que nadie lo pidiera.
 *
 * Lo que **no** cubre, y queda dicho: la junta anterior a la épica vista desde PostgreSQL. La
 * columna `originated_by` nace NULL en las filas que ya estaban y eso lo comprueban
 * `test/integration/shared/record-circle-originator.migration.spec.ts` sobre el esquema real y
 * `test/e2e/join-circle.e2e-spec.ts` sobre la API; aquí se comprueba lo que el dominio y los
 * casos de uso hacen con esa fila, que es lo que ninguna de las dos mira.
 */

// Los casos de uso de unión y de cola dejan traza; aquí no se comprueba.
beforeAll(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterAll(() => jest.restoreAllMocks());

const pen = (major: number) => Money.of(major * 100, 'PEN');

const ANA = { userId: 'ana' };
/** El «hoy» del reloj de las pruebas, en Lima: 15 de octubre de 2026. */
const TODAY = LocalDate.fromDate(JOIN_NOW, 'America/Lima');
/** El pozo y la duración de referencia: 30.000 PEN en 6 turnos, cuota base de 5.000. */
const PAYOUT = pen(30_000);
const TURNS = 6;

interface CircleProps {
  payout?: Money;
  turns?: number;
  startsOn?: Period;
  cadence?: Cadence;
  /** Usuarios con puesto, en orden desde el 1. */
  members?: readonly string[];
  /** Puestos de los expulsados que todavía no cobraron: la junta queda en curso. */
  vacancies?: readonly number[];
  originatedBy?: string | null;
}

function inventory() {
  const circles = new InMemoryCircleRepository();
  const add = (id: string, props: CircleProps = {}): Circle => {
    const terms = CircleTerms.create({
      payout: props.payout ?? PAYOUT,
      turns: props.turns ?? TURNS,
      cadence: props.cadence ?? Cadence.monthly,
      startsOn: props.startsOn ?? Period.of(2026, 11),
    });
    const memberships: Membership[] = (props.members ?? []).map((userId, index) => ({
      userId,
      position: index + 1,
      idempotencyKey: `k-${id}-${userId}`,
    }));
    const circle = Circle.restore({
      id,
      terms,
      memberships: memberships.filter(({ position }) => !props.vacancies?.includes(position)),
      running: props.vacancies ? { vacancies: [...props.vacancies] } : null,
      // Ausente en las juntas anteriores a la épica, que es como nacen aquí salvo que se diga.
      originatedBy: props.originatedBy ?? null,
    });
    circles.add(circle);
    return circle;
  };
  return { circles, add };
}

const recommendationsFor = (circles: InMemoryCircleRepository, limit = 5) =>
  new ListRecommendedCirclesUseCase(
    joinConfigsFor(TEST_CURRENCIES),
    circles,
    pricingResolver(TEST_PRICING),
    assignmentResolver(),
    recommendationsResolver(limit),
    cycleSettingsResolver({ dueDay: TEST_DUE_DAY }),
    currenciesResolver(TEST_CURRENCIES),
    new TestClock(JOIN_NOW),
  );

const slotsFor = (circles: InMemoryCircleRepository) =>
  new GetAvailableSlotsUseCase(
    joinConfigsFor(TEST_CURRENCIES),
    circles,
    pricingResolver(TEST_PRICING),
    assignmentResolver(),
    cycleSettingsResolver({ dueDay: TEST_DUE_DAY }),
    { applicantFor: () => Promise.resolve(ELIGIBLE) },
    historyWith(1),
    trustResolver(),
    new TestClock(JOIN_NOW),
  );

describe('Las recomendaciones de un inventario fijo no cambiaron (COPAYNI-159)', () => {
  /**
   * El inventario de referencia, con un caso de cada clase de los que decide el filtro. Todas las
   * juntas nacen como las anteriores a la épica: sin originador y públicas.
   *
   * La que está **en curso con una vacante** (COPAYNI-59) empieza en agosto y tiene libre el
   * puesto 6: hoy es 15 de octubre, el vencimiento del mes (día 5) ya pasó, así que quien la tome
   * entra desde el mes 3 —`vacancyJoinMonth`— y la vacante sigue abierta porque 3 < 6.
   */
  const seeded = () => {
    const { circles, add } = inventory();
    add('viejo', { members: ['bruno'] });
    add('en-curso-con-vacante', {
      startsOn: Period.of(2026, 8),
      members: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
      vacancies: [6],
    });
    add('lleno', { members: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'] });
    add('ya-es-miembro', { members: ['ana'] });
    add('pozo-fuera-de-rango', { payout: pen(240_000) });
    add('duracion-no-ofrecida', { turns: 8, payout: pen(24_000) });
    add('en-curso-sin-vacante', {
      startsOn: Period.of(2026, 8),
      members: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'],
      vacancies: [],
    });
    add('nuevo', { startsOn: Period.of(2027, 1) });
    return circles;
  };

  it('devuelve el mismo conjunto y en el mismo orden', async () => {
    const recommended = await recommendationsFor(seeded()).execute(ANA);

    // Del más antiguo al más nuevo, que es el orden de alta: el criterio coherente con
    // `fill_oldest` y el mismo de antes de la épica.
    expect(recommended.map(({ circleId }) => circleId)).toEqual([
      'viejo',
      'en-curso-con-vacante',
      'nuevo',
    ]);
  });

  it('con los mismos importes y vacantes de siempre', async () => {
    const [viejo, enCurso] = await recommendationsFor(seeded()).execute(ANA);

    // `availableSlots: circle.availablePositions().length` para la que no empezó, y las vacantes
    // abiertas para la que sí; `adminFee: pricing.quote(terms, 1).adminFee`.
    expect(viejo).toMatchObject({
      availableSlots: TURNS - 1,
      adminFee: TEST_PRICING.quote(viejo!.terms, 1).adminFee,
      vacancies: [],
    });
    expect(viejo?.terms.baseInstallment).toEqual(PAYOUT.allocate(TURNS)[0]);
    expect(enCurso).toMatchObject({
      availableSlots: 1,
      // El mes de cobro del puesto 6 de una junta que empezó en agosto: `startsOn.addMonths(5)`.
      vacancies: [{ position: 6, payoutPeriod: Period.of(2026, 8).addMonths(5) }],
    });
  });

  it('y dos peticiones seguidas devuelven exactamente lo mismo', async () => {
    // La recomendación no guarda estado ni depende del orden de llegada: pedirla dos veces con el
    // mismo inventario tiene que dar el mismo objeto, campo a campo.
    const useCase = recommendationsFor(seeded());

    expect(await useCase.execute(ANA)).toEqual(await useCase.execute(ANA));
  });

  it('una junta que alguien originó se recomienda igual que las anteriores a la épica', async () => {
    // El originador es una columna nueva (COPAYNI-152). Si decidiera algo en la recomendación,
    // las juntas abiertas desde la épica desaparecerían del Home de todos los demás.
    const { circles, add } = inventory();
    add('sin-originador', { members: ['bruno'] });
    add('originada', { members: ['bruno'], originatedBy: 'bruno' });

    const recommended = await recommendationsFor(circles).execute(ANA);

    expect(recommended.map(({ circleId }) => circleId)).toEqual(['sin-originador', 'originada']);
  });
});

describe('Las condiciones de una junta existente llevan a esa junta (COPAYNI-159)', () => {
  const ask = (circles: InMemoryCircleRepository, payout = PAYOUT, turns = TURNS) =>
    slotsFor(circles).execute(ANA, payout.amount, turns);

  it('el emparejamiento devuelve la junta que ya existe, con sus términos', async () => {
    const { circles, add } = inventory();
    const existente = add('existente', { members: ['bruno'] });

    const offered = await ask(circles);

    expect(offered.circleId).toBe('existente');
    // `matchOf(payout, circle.terms.payout)` con el pozo exacto, y los términos de la junta
    // ofrecida —su arranque, no el que se recalcularía hoy—.
    expect(offered.match).toBe('exact');
    expect(offered.requestedPayout).toBeNull();
    expect(offered.terms.startsOnPeriod).toEqual(existente.terms.startsOnPeriod);
    expect(offered.slots).toHaveLength(TURNS);
  });

  it('entre dos juntas iguales, la más antigua, y es la misma que recomienda el Home', async () => {
    const { circles, add } = inventory();
    add('primera', { members: ['bruno'] });
    add('segunda', { members: ['carla'] });

    const offered = await ask(circles);
    const [recommended] = await recommendationsFor(circles).execute(ANA);

    expect(offered.circleId).toBe('primera');
    // La promesa de COPAYNI-25: «`slots` ofrece el mismo círculo mientras siga siendo el más
    // antiguo con esas condiciones». Dos criterios distintos que tienen que coincidir.
    expect(recommended?.circleId).toBe(offered.circleId);
  });

  it('que la haya originado alguien no la saca del emparejamiento', async () => {
    const { circles, add } = inventory();
    add('originada', { members: ['bruno'], originatedBy: 'bruno' });

    await expect(ask(circles)).resolves.toMatchObject({ circleId: 'originada', match: 'exact' });
  });

  it('un pozo distinto no se empareja con el margen en cero', async () => {
    // `payoutWindow(payout, 0)` exige el pozo exacto: un 2 % de diferencia no es la misma cesta.
    // Es lo que hace el producto mientras el PO no encienda el margen (COPAYNI-155), y por eso el
    // inventario de antes de la épica se empareja igual.
    const { circles, add } = inventory();
    add('pozo-vecino', { payout: pen(30_600), members: ['bruno'] });

    const offered = await ask(circles);

    expect(offered.circleId).toBeNull();
    expect(offered.match).toBe('new');
    // Y la junta que se cotiza es la que se abriría: el mes siguiente, con un mes de desfase.
    expect(offered.terms.startsOnPeriod.toString()).toBe('2026-11');
  });

  it('una junta en curso con vacante se sigue ofreciendo por su identificador', async () => {
    // El otro camino de COPAYNI-59: el Home la recomienda y la pantalla de puestos la nombra.
    const { circles, add } = inventory();
    add('en-curso-con-vacante', {
      startsOn: Period.of(2026, 8),
      members: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
      vacancies: [6],
    });

    const offered = await slotsFor(circles).execute(
      ANA,
      PAYOUT.amount,
      TURNS,
      'en-curso-con-vacante',
    );

    expect(offered.circleId).toBe('en-curso-con-vacante');
    // Se cotizan los seis puestos y solo la vacante se puede tomar: `openVacancies` decide el
    // `available`, no la lista.
    expect(
      offered.slots.filter(({ available }) => available).map(({ position }) => position),
    ).toEqual([6]);
  });
});

describe('El límite mensual cierra todos los caminos de unión (COPAYNI-159)', () => {
  const TERMS = CircleTerms.create({
    payout: PAYOUT,
    turns: TURNS,
    cadence: Cadence.monthly,
    startsOn: Period.of(2026, 11),
  });
  const POSITION = 3;
  /**
   * Lo que esa persona pagaría en su mes más caro. Es el importe contra el que mide
   * `assertCanJoin`: las cuotas del puesto, agrupadas por mes (`monthlyPayInOf`).
   */
  const heaviestMonth = (terms = TERMS, position = POSITION): Money => {
    const { installments } = TEST_PRICING.quote(terms, position);
    return installments.reduce((most, amount) => (amount.amount > most.amount ? amount : most));
  };
  const withLimit = (limit: Money) => ({ ...ELIGIBLE, monthlyPayInLimit: limit });
  const command = (circleId: string | null, overrides: Record<string, unknown> = {}) => ({
    userId: 'ana',
    circleId,
    payoutAmount: PAYOUT.amount,
    months: TURNS,
    position: POSITION,
    idempotencyKey: 'key-ana',
    termsVersion: TEST_TERMS_VERSION,
    ...overrides,
  });

  /** Un céntimo por debajo del mes más caro: la unión tiene que negarse en los tres caminos. */
  const justUnder = () => Money.of(heaviestMonth().amount - 1, 'PEN');

  it('unirse a una junta que existe', async () => {
    const { circles, add } = inventory();
    add('existente', { members: ['bruno'] });
    const useCase = createJoinCircleUseCase(circles, { applicant: withLimit(justUnder()) });

    await expect(useCase.execute(command('existente'))).rejects.toThrow(MonthlyLimitExceededError);
  });

  it('abrir una junta nueva', async () => {
    const { circles } = inventory();
    const useCase = createJoinCircleUseCase(circles, { applicant: withLimit(justUnder()) });

    await expect(useCase.execute(command(null, { intent: 'originate' }))).rejects.toThrow(
      MonthlyLimitExceededError,
    );
  });

  it('el camino de compatibilidad, que no declara intención', async () => {
    // El `circleId` nulo sin intención sigue abriendo junta (COPAYNI-152); la puerta del límite
    // es la misma, porque vive en la elegibilidad y no en la intención.
    const { circles } = inventory();
    const useCase = createJoinCircleUseCase(circles, { applicant: withLimit(justUnder()) });

    await expect(useCase.execute(command(null))).rejects.toThrow(MonthlyLimitExceededError);
  });

  it('y apuntarse a la cola', async () => {
    const { circles } = inventory();
    const queues = new InMemoryCircleQueueRepository(circles);
    const useCase = createCircleQueueUseCase(circles, queues, {
      applicant: withLimit(justUnder()),
    });

    await expect(
      useCase.execute({
        userId: 'ana',
        payoutAmount: PAYOUT.amount,
        months: TURNS,
        position: POSITION,
        idempotencyKey: 'key-ana',
        termsVersion: TEST_TERMS_VERSION,
      }),
    ).rejects.toThrow(MonthlyLimitExceededError);
  });

  it('con el límite justo en el mes más caro, la unión pasa', async () => {
    // El otro lado de la medida: si el límite fuera el total de la junta, o la cuota base sin
    // Admin Fees, esta prueba y la primera no podrían pasar las dos.
    const { circles, add } = inventory();
    add('existente', { members: ['bruno'] });
    const useCase = createJoinCircleUseCase(circles, { applicant: withLimit(heaviestMonth()) });

    await expect(useCase.execute(command('existente'))).resolves.toMatchObject({
      circleId: 'existente',
      created: true,
    });
  });

  describe('incluido el monto que sugiere una alternativa', () => {
    /**
     * Una configuración donde un monto del slider **no** admite ninguna duración, que es cuando
     * aparecen las alternativas (COPAYNI-125). Con las duraciones de producción no ocurre: todo
     * múltiplo del salto se divide entre 10. Aquí se ofrecen 6 y 12, y 3.500 no se divide entre
     * ninguna de las dos.
     */
    const ALTERNATIVES_CONFIG = JoinConfig.create({
      payoutRange: PayoutRange.create({ min: pen(3_000), max: pen(120_000), step: pen(500) }),
      savingProgramMax: TEST_JOIN_CONFIG.savingProgramMax,
      userPayoutLimit: null,
      durationOptions: [6, 12],
    });

    const suggestion = async () => {
      const useCase = new GetInstallmentOptionsUseCase(
        { getForUser: () => Promise.resolve(ALTERNATIVES_CONFIG) },
        assignmentResolver(),
      );
      const { options, alternatives } = await useCase.execute(ANA, pen(3_500).amount);
      expect(options).toEqual([]);
      const [first] = alternatives;
      const option = first?.options[0];
      expect(option).toBeDefined();
      return { payout: first!.payout, turns: option!.turns };
    };

    it('tampoco entra por ahí quien no puede pagarla', async () => {
      // La alternativa es un catálogo del rango, no una lista filtrada por la persona: nadie le
      // resta su límite mensual antes de enseñársela. Lo que tiene que seguir siendo cierto es
      // que entrar con ese monto pasa por la misma puerta.
      const { payout, turns } = await suggestion();
      const terms = CircleTerms.create({
        payout,
        turns,
        cadence: Cadence.monthly,
        startsOn: Period.of(2026, 11),
      });
      const limit = Money.of(heaviestMonth(terms, 1).amount - 1, 'PEN');
      const { circles } = inventory();
      const useCase = createJoinCircleUseCase(circles, { applicant: withLimit(limit) });

      await expect(
        useCase.execute(
          command(null, {
            intent: 'originate',
            payoutAmount: payout.amount,
            months: turns,
            position: 1,
          }),
        ),
      ).rejects.toThrow(MonthlyLimitExceededError);
    });
  });
});

describe('Una junta anterior a la épica se lee y se opera (COPAYNI-159)', () => {
  /**
   * La fila que ya estaba: `originated_by` en NULL y sin visibilidad guardada. Las dos columnas
   * son de esta épica, y la pregunta del criterio es si el dominio sabe leerlas ausentes.
   */
  const legacy = () => {
    const { circles, add } = inventory();
    const circle = add('anterior', { members: ['bruno'], originatedBy: null });
    return { circles, circle };
  };

  it('sin originador y pública por omisión', () => {
    const { circle } = legacy();

    expect(circle.originatedBy).toBeNull();
    // `visibility` ausente es `public`: es lo que eran todas antes de COPAYNI-160.
    expect(circle.visibility).toBe('public');
    expect(circle.isDiscoverable()).toBe(true);
  });

  it('se recomienda, se empareja y admite a alguien más', async () => {
    const { circles } = legacy();

    await expect(recommendationsFor(circles).execute(ANA)).resolves.toMatchObject([
      { circleId: 'anterior' },
    ]);
    await expect(slotsFor(circles).execute(ANA, PAYOUT.amount, TURNS)).resolves.toMatchObject({
      circleId: 'anterior',
      match: 'exact',
    });
    await expect(
      createJoinCircleUseCase(circles).execute({
        userId: 'ana',
        circleId: 'anterior',
        payoutAmount: PAYOUT.amount,
        months: TURNS,
        position: 3,
        idempotencyKey: 'key-ana',
        termsVersion: TEST_TERMS_VERSION,
      }),
    ).resolves.toMatchObject({ circleId: 'anterior', created: true });
  });

  it('y no consume el tope por cesta de nadie', async () => {
    /*
     * El tope cuenta por `originated_by` (COPAYNI-156). Una junta anterior no tiene originador,
     * así que no se le puede cobrar a nadie: si se contara como de quien la abrió —que no consta—
     * o como de su primer miembro, la épica le habría cerrado la puerta a gente que no hizo nada.
     */
    const { circles } = legacy();

    await expect(
      circles.countOpenOriginated({
        userId: 'bruno',
        payout: PAYOUT,
        months: TURNS,
        cadence: Cadence.monthly,
        startsAfter: TODAY,
      }),
    ).resolves.toBe(0);
  });
});
