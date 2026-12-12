import {
  type CircleAssignmentSettings,
  GetAvailableSlotsUseCase,
} from '@src/modules/circles/application/use-cases/get-available-slots.use-case';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import { JoinConfig } from '@src/modules/circles/domain/entities/join-config';
import { SlotPricing } from '@src/modules/circles/domain/services/slot-pricing';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { PayoutRange } from '@src/modules/circles/domain/value-objects/payout-range';
import { SlotPricingRules } from '@src/modules/circles/domain/value-objects/slot-pricing-rules';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import {
  assignmentResolver,
  cycleSettingsResolver,
  ELIGIBLE,
  historyWith,
  pricingResolver,
  trustResolver,
} from '@test/support/join-circle.fixture';

const pen = (major: number) => Money.of(major * 100, 'PEN');
const ANA = { userId: 'ana' };

/** Los valores por defecto de la configuración (iguales al adaptador falso de mobile). */
const PRICING = new SlotPricing(
  SlotPricingRules.create({
    fastestShareBps: 2_500,
    highestShareBps: 2_500,
    maxFeeBps: 1_000,
    maxDiscountBps: 500,
    adminFeeBps: 1_200,
    adminFeeMode: 'added_to_installments',
  }),
);

const JOIN_CONFIG = JoinConfig.create({
  payoutRange: PayoutRange.create({ min: pen(3_000), max: pen(120_000), step: pen(500) }),
  savingProgramMax: pen(1_000_000),
  userPayoutLimit: null,
  durationOptions: [6, 10, 12],
});

/** 2026-11-01 03:00 UTC: en Lima todavía es 31 de octubre. */
const NOW = new Date('2026-11-01T03:00:00Z');

function setup(settings: Partial<CircleAssignmentSettings> = {}) {
  const circles = new InMemoryCircleRepository();
  const useCase = new GetAvailableSlotsUseCase(
    { getForUser: () => Promise.resolve(JOIN_CONFIG) },
    circles,
    pricingResolver(PRICING),
    assignmentResolver(settings),
    cycleSettingsResolver({ dueDay: 5 }),
    { applicantFor: () => Promise.resolve(ELIGIBLE) },
    historyWith(1),
    trustResolver(),
    new TestClock(NOW),
  );
  const addCircle = (
    id: string,
    props: {
      months?: number;
      startsOn?: Period;
      members?: [string, number][];
      /** Pozo en soles. Lo pide el emparejamiento con margen (COPAYNI-155). */
      payout?: number;
    } = {},
  ) =>
    circles.add(
      Circle.restore({
        id,
        terms: CircleTerms.create({
          payout: pen(props.payout ?? 30_000),
          months: props.months ?? 10,
          startsOn: props.startsOn ?? Period.of(2026, 12),
        }),
        memberships: (props.members ?? []).map(([userId, position]) => ({
          userId,
          position,
          idempotencyKey: `k-${userId}`,
        })),
      }),
    );
  return { useCase, addCircle };
}

const slotsOf = (useCase: GetAvailableSlotsUseCase, months = 10) =>
  useCase.execute(ANA, 3_000_000, months);

describe('GetAvailableSlotsUseCase', () => {
  it('sin círculos abiertos ofrece uno nuevo que empieza el mes siguiente en la zona del negocio', async () => {
    const result = await slotsOf(setup().useCase);

    expect(result.circleId).toBeNull();
    // En Lima es octubre: empieza en noviembre, aunque en UTC ya sea noviembre.
    expect(result.terms.startsOnPeriod.toString()).toBe('2026-11');
    expect(result.slots.every(({ available }) => available)).toBe(true);
  });

  it('aplica el precio configurado, igual que el adaptador falso de mobile', async () => {
    const { slots } = await slotsOf(setup().useCase);

    expect(slots.map(({ type }) => type)).toEqual([
      ...Array<string>(2).fill('fastest_payout'),
      ...Array<string>(6).fill('lowest_fees'),
      ...Array<string>(2).fill('highest_return'),
    ]);
    expect(slots.map(({ fee }) => fee.amount / 100)).toEqual([
      3_000, 1_500, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(slots.map(({ discount }) => discount.amount / 100)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 750, 1_500,
    ]);
    expect(slots[0]?.payoutPeriod.toString()).toBe('2026-11');
  });

  it('fill_oldest completa el círculo abierto más antiguo y marca los slots ocupados', async () => {
    const { useCase, addCircle } = setup();
    addCircle('c-oldest', {
      startsOn: Period.of(2027, 1),
      members: [
        ['beto', 1],
        ['caro', 9],
      ],
    });
    addCircle('c-newer', { members: [['dani', 2]] });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBe('c-oldest');
    expect(result.terms.startsOnPeriod.toString()).toBe('2027-01');
    expect(
      result.slots.filter(({ available }) => !available).map(({ position }) => position),
    ).toEqual([1, 9]);
  });

  it('salta los círculos que ya empezaron, están llenos, tienen otras condiciones o donde ya es miembro', async () => {
    const { useCase, addCircle } = setup();
    addCircle('c-started', { startsOn: Period.of(2026, 10) });
    addCircle('c-full', {
      months: 6,
      members: ['a', 'b', 'c', 'd', 'e', 'f'].map((user, index) => [user, index + 1]),
    });
    addCircle('c-other-months', { months: 12 });
    addCircle('c-member', { members: [['ana', 3]] });
    addCircle('c-joinable');

    expect((await slotsOf(useCase)).circleId).toBe('c-joinable');
    expect((await slotsOf(useCase, 6)).circleId).toBeNull();
  });

  it('always_new ignora los círculos abiertos y respeta el desfase configurado', async () => {
    const { useCase, addCircle } = setup({ strategy: 'always_new', startOffsetMonths: 2 });
    addCircle('c-joinable');

    const result = await slotsOf(useCase);
    expect(result.circleId).toBeNull();
    expect(result.terms.startsOnPeriod.toString()).toBe('2026-12');
  });

  it('rechaza una duración no ofrecida y un payout fuera del rango', async () => {
    const { useCase } = setup();
    await expect(useCase.execute(ANA, 3_000_000, 7)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { months: 'not_offered' },
    });
    await expect(useCase.execute(ANA, 3_000_050, 10)).rejects.toMatchObject({
      code: 'PAYOUT_NOT_ALLOWED',
    });
  });
});

describe('Period.fromDate', () => {
  it('usa la zona horaria pedida para el mes calendario', () => {
    expect(Period.fromDate(NOW, 'America/Lima').toString()).toBe('2026-10');
    expect(Period.fromDate(NOW, 'UTC').toString()).toBe('2026-11');
    expect(Period.of(2026, 11).isAfter(Period.of(2026, 10))).toBe(true);
    expect(Period.of(2026, 10).isAfter(Period.of(2026, 10))).toBe(false);
  });
});

/**
 * Dirigir a la junta existente más cercana (COPAYNI-155).
 *
 * El pozo pedido en todas es 30.000 (`slotsOf`). Un margen de 1000 bps son 3.000 soles, así que
 * 28.000 entra y 26.000 no: los dos bordes se prueban con el mismo margen para que el que falla
 * señale el borde y no la configuración.
 */
describe('GetAvailableSlotsUseCase, junta más cercana (COPAYNI-155)', () => {
  it('sin margen, una junta de otro pozo no sirve y se ofrece una nueva', async () => {
    const { useCase, addCircle } = setup({ matchPayoutToleranceBps: 0 });
    addCircle('c-cerca', { payout: 28_000 });

    const result = await slotsOf(useCase);

    // Es el comportamiento anterior a COPAYNI-155, y es el que se despliega: el parámetro nace
    // en cero, así que esta prueba es la que garantiza que el despliegue no mueve a nadie.
    expect(result.circleId).toBeNull();
    expect(result.match).toBe('new');
    expect(result.requestedPayout).toBeNull();
  });

  it('con margen dirige a la junta cercana y lo declara', async () => {
    const { useCase, addCircle } = setup({ matchPayoutToleranceBps: 1_000 });
    addCircle('c-cerca', { payout: 28_000 });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBe('c-cerca');
    expect(result.match).toBe('nearby');
    // Los términos son los de la junta ofrecida; el pozo pedido viaja aparte para que la
    // pantalla pueda decir «pediste 30.000, esta es de 28.000» antes de confirmar.
    expect(result.terms.payout.amount).toBe(2_800_000);
    expect(result.requestedPayout?.amount).toBe(3_000_000);
  });

  it('fuera del margen sigue abriendo una junta nueva', async () => {
    const { useCase, addCircle } = setup({ matchPayoutToleranceBps: 1_000 });
    addCircle('c-lejos', { payout: 26_000 });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBeNull();
    expect(result.match).toBe('new');
  });

  it('la exacta gana a la cercana aunque sea más nueva', async () => {
    const { useCase, addCircle } = setup({ matchPayoutToleranceBps: 1_000 });
    // La cercana se da de alta primero: por antigüedad ganaría ella, y el orden correcto es
    // cercanía primero. Sin esto, encender el margen desviaría a gente que tenía su junta.
    addCircle('c-cerca', { payout: 28_000 });
    addCircle('c-exacta', { payout: 30_000 });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBe('c-exacta');
    expect(result.match).toBe('exact');
    expect(result.requestedPayout).toBeNull();
  });

  it('entre dos cercanas gana la de pozo más parecido', async () => {
    const { useCase, addCircle } = setup({ matchPayoutToleranceBps: 1_000 });
    addCircle('c-lejana', { payout: 27_500 });
    addCircle('c-cercana', { payout: 29_500 });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBe('c-cercana');
  });

  it('el margen no estira la duración, que es la que el usuario eligió', async () => {
    const { useCase, addCircle } = setup({ matchPayoutToleranceBps: 1_000 });
    // Mismo pozo exacto, otra duración: no vale. El margen es del pozo y de nada más, porque
    // los turnos son el número de cuotas que se va a pagar.
    addCircle('c-otra-duracion', { payout: 30_000, months: 12 });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBeNull();
    expect(result.match).toBe('new');
  });

  it('always_new no empareja ni con margen', async () => {
    const { useCase, addCircle } = setup({
      strategy: 'always_new',
      matchPayoutToleranceBps: 1_000,
    });
    addCircle('c-cerca', { payout: 28_000 });

    const result = await slotsOf(useCase);

    expect(result.circleId).toBeNull();
    expect(result.match).toBe('new');
  });
});

/**
 * Los turnos de una junta privada, antes de que exista (COPAYNI-161).
 *
 * Son dos efectos de la misma visibilidad y los dos se comprueban aquí porque ninguno se ve en la
 * respuesta: `visibility` no viaja al cliente. Lo que viaja es el `circleId` —que tiene que ser
 * nulo— y la `restriction` de cada turno, que es donde se nota la decisión de COPAYNI-168.
 */
describe('GetAvailableSlotsUseCase, para una junta privada (COPAYNI-161)', () => {
  const privateSlots = (useCase: GetAvailableSlotsUseCase) =>
    useCase.execute(ANA, 3_000_000, 10, undefined, undefined, undefined, undefined, 'private');

  it('no empareja la junta pública que habría encajado: cotiza una nueva', async () => {
    const { useCase, addCircle } = setup();
    addCircle('c-publica', { payout: 30_000 });

    const result = await privateSlots(useCase);

    expect(result.circleId).toBeNull();
    expect(result.match).toBe('new');
    // Y la pública sigue siendo la que se ofrece cuando no se pide nada: el cambio no la toca.
    expect((await slotsOf(useCase)).circleId).toBe('c-publica');
  });

  it('la regla de confianza se resuelve con el perfil privado, no con el público', async () => {
    /*
     * El perfil de las pruebas (`TEST_TRUST`) es estricto en las dos visibilidades, así que esta
     * prueba necesita la decisión real: privado relajado, público no. Es la combinación de
     * COPAYNI-168, y sin ella no se distinguiría una visibilidad de la otra.
     */
    const relaxed = new GetAvailableSlotsUseCase(
      { getForUser: () => Promise.resolve(JOIN_CONFIG) },
      new InMemoryCircleRepository(),
      pricingResolver(PRICING),
      assignmentResolver(),
      cycleSettingsResolver({ dueDay: 5 }),
      { applicantFor: () => Promise.resolve(ELIGIBLE) },
      // Una cuenta nueva: identidad verificada, ninguna junta terminada y sin comprobante.
      historyWith(0),
      trustResolver({
        fastestMinCompletedCircles: { public: 1, private: 0 },
        lowestFeesRequiresIncome: { public: true, private: false },
      }),
      new TestClock(NOW),
    );

    const asPrivate = await privateSlots(relaxed);
    const asPublic = await slotsOf(relaxed);

    /*
     * En la privada puede tomar cualquiera de los diez turnos. En la pública, los dos rápidos le
     * piden la junta terminada que no tiene: es el caso que la épica existe para habilitar, y lo
     * que se comprueba es que la misma cuenta recibe una respuesta distinta según la clase de
     * junta que pidió.
     */
    expect(asPrivate.slots.every(({ restriction }) => restriction === null)).toBe(true);
    expect(asPublic.slots.filter(({ restriction }) => restriction !== null)).toEqual([
      expect.objectContaining({ position: 1, restriction: 'trust_required' }),
      expect.objectContaining({ position: 2, restriction: 'trust_required' }),
    ]);
  });
});
