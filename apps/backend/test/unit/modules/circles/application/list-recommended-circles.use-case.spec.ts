import { ListRecommendedCirclesUseCase } from '@src/modules/circles/application/use-cases/list-recommended-circles.use-case';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import {
  assignmentResolver,
  cycleSettingsResolver,
  currenciesResolver,
  joinConfigsFor,
  pricingResolver,
  recommendationsResolver,
  TEST_CURRENCIES,
  TEST_CURRENCIES_WITH_USD,
  TEST_PRICING,
} from '@test/support/join-circle.fixture';

const pen = (major: number) => Money.of(major * 100, 'PEN');
const ANA = { userId: 'ana' };
/** 15 de octubre de 2026 en Lima. */
const NOW = new Date('2026-10-15T15:00:00Z');

function setup(limit = 5, currencies = TEST_CURRENCIES) {
  const circles = new InMemoryCircleRepository();
  // Cuántas filas se piden de verdad: es lo que hace comprobable el tope de lectura (COPAYNI-147).
  let requested = 0;
  const counting: typeof circles = Object.assign(Object.create(circles) as typeof circles, {
    listJoinable: (criteria: Parameters<typeof circles.listJoinable>[0]) => {
      requested += criteria.limit;
      return circles.listJoinable(criteria);
    },
  });
  const useCase = new ListRecommendedCirclesUseCase(
    joinConfigsFor(currencies),
    counting,
    pricingResolver(TEST_PRICING),
    assignmentResolver(),
    recommendationsResolver(limit),
    cycleSettingsResolver({ dueDay: 5 }),
    currenciesResolver(currencies),
    new TestClock(NOW),
  );
  const addCircle = (
    id: string,
    props: {
      payout?: Money;
      months?: number;
      startsOn?: Period;
      members?: string[];
      cadence?: Cadence;
    } = {},
  ) =>
    circles.add(
      Circle.restore({
        id,
        terms: CircleTerms.create({
          payout: props.payout ?? pen(30_000),
          turns: props.months ?? 6,
          cadence: props.cadence ?? Cadence.monthly,
          startsOn: props.startsOn ?? Period.of(2026, 11),
        }),
        memberships: (props.members ?? []).map((userId, index) => ({
          userId,
          position: index + 1,
          idempotencyKey: `k-${id}-${userId}`,
        })),
      }),
    );
  return { useCase, addCircle, rowsRead: () => requested };
}

describe('ListRecommendedCirclesUseCase', () => {
  it('no recomienda una junta de una cadencia que el cliente no declaró (COPAYNI-115)', async () => {
    // La app publicada no declara nada: una recomendación que no sabe dibujar es peor que
    // ninguna, porque mostraría cifras y fechas equivocadas sobre dinero real.
    const { useCase, addCircle } = setup();
    addCircle('mensual');
    addCircle('semanal', { cadence: Cadence.weekly, startsOn: Period.of(2026, 11) });

    const recommended = await useCase.execute(ANA);

    expect(recommended.map(({ circleId }) => circleId)).toEqual(['mensual']);
  });

  it('declarando la cadencia, esa junta sí se recomienda', async () => {
    const { useCase, addCircle } = setup();
    addCircle('mensual');
    addCircle('semanal', { cadence: Cadence.weekly, startsOn: Period.of(2026, 11) });

    const recommended = await useCase.execute(ANA, [Cadence.monthly, Cadence.weekly]);

    expect(recommended.map(({ circleId }) => circleId)).toEqual(['mensual', 'semanal']);
  });

  it('recomienda los círculos que admiten al usuario, del más antiguo al más nuevo', async () => {
    const { useCase, addCircle } = setup();
    addCircle('empezado', { startsOn: Period.of(2026, 10) });
    addCircle('lleno', { members: ['b', 'c', 'd', 'e', 'f', 'g'] });
    addCircle('ya-es-miembro', { members: ['ana'] });
    addCircle('payout-fuera-de-rango', { payout: pen(240_000) });
    addCircle('duracion-no-ofrecida', { months: 8 });
    addCircle('viejo', { members: ['b'] });
    addCircle('nuevo', { startsOn: Period.of(2027, 1) });

    const recommended = await useCase.execute(ANA);
    expect(recommended.map(({ circleId }) => circleId)).toEqual(['viejo', 'nuevo']);
    expect(recommended[0]).toMatchObject({
      availableSlots: 5,
      adminFee: TEST_PRICING.quote(recommended[0]!.terms, 1).adminFee,
    });
    expect(recommended[0]?.terms.baseInstallment).toEqual(pen(5_000));
  });

  it('respeta el límite configurado', async () => {
    const { useCase, addCircle } = setup(2);
    ['a', 'b', 'c'].forEach((id) => addCircle(id));
    await expect(useCase.execute(ANA)).resolves.toHaveLength(2);
  });

  it("recomienda Game'yas en USD solo si USD está habilitada y su payout está en el rango (M2)", async () => {
    const usd = (major: number) => Money.of(major * 100, 'USD');
    const withUsd = setup(5, TEST_CURRENCIES_WITH_USD);
    withUsd.addCircle('usd', { payout: usd(8_400) });
    withUsd.addCircle('usd-fuera-de-salto', { payout: usd(8_010) });
    withUsd.addCircle('pen');
    await expect(withUsd.useCase.execute(ANA)).resolves.toEqual([
      expect.objectContaining({ circleId: 'usd' }),
      expect.objectContaining({ circleId: 'pen' }),
    ]);

    const penOnly = setup();
    penOnly.addCircle('usd', { payout: usd(8_400) });
    await expect(penOnly.useCase.execute(ANA)).resolves.toEqual([]);
  });

  it('sin círculos abiertos no recomienda nada', async () => {
    await expect(setup().useCase.execute(ANA)).resolves.toEqual([]);
  });

  /**
   * El tope de filas dejó de decidir qué se ve (COPAYNI-147).
   *
   * El orden es por antigüedad, y las juntas abiertas más antiguas son justamente las que no han
   * logrado llenarse: una ventana fija se llenaba con las que nadie quiso, los filtros las
   * descartaban todas y la recomendación volvía vacía aunque hubiera juntas compatibles más
   * nuevas. Las tres pruebas usan 50 descartables porque ese es el tamaño de página.
   */
  describe('la ventana no decide qué se ve (COPAYNI-147)', () => {
    /** 50 juntas que el filtro de condiciones descarta: su duración no está ofrecida. */
    const fillWithRejects = (addCircle: ReturnType<typeof setup>['addCircle']) => {
      for (let i = 0; i < 50; i += 1) addCircle(`descartable-${i}`, { months: 8 });
    };

    it('ofrece una junta compatible que quedó fuera de las 50 más antiguas', async () => {
      const { useCase, addCircle } = setup();
      fillWithRejects(addCircle);
      addCircle('compatible-nueva', { startsOn: Period.of(2027, 1) });

      const recommended = await useCase.execute(ANA);

      expect(recommended.map(({ circleId }) => circleId)).toEqual(['compatible-nueva']);
    });

    it('con la ventana entera incompatible, no devuelve vacío', async () => {
      const { useCase, addCircle } = setup();
      // Incompatibles por pozo, no por duración: el envenenamiento no depende del motivo.
      for (let i = 0; i < 50; i += 1) addCircle(`fuera-de-rango-${i}`, { payout: pen(240_000) });
      addCircle('alcanzable');

      await expect(useCase.execute(ANA)).resolves.toEqual([
        expect.objectContaining({ circleId: 'alcanzable' }),
      ]);
    });

    it('lee un número acotado de filas aunque haya muchísimas juntas abiertas', async () => {
      const { useCase, addCircle, rowsRead } = setup();
      // Ninguna compatible: es el caso que obliga a recorrer hasta el tope y rendirse.
      for (let i = 0; i < 1_000; i += 1) addCircle(`descartable-${i}`, { months: 8 });

      await expect(useCase.execute(ANA)).resolves.toEqual([]);
      // El tope declarado en el caso de uso, no la tabla entera.
      expect(rowsRead()).toBe(500);
    });

    it('paginar no duplica ni se salta juntas cuando el límite pasa de una página', async () => {
      const { useCase, addCircle } = setup(60);
      for (let i = 0; i < 60; i += 1) addCircle(`compatible-${i}`);

      const ids = (await useCase.execute(ANA)).map(({ circleId }) => circleId);

      expect(ids).toHaveLength(60);
      expect(new Set(ids).size).toBe(60);
    });
  });
});
