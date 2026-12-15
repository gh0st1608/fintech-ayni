import { ListCircleAlternativesUseCase } from '@src/modules/circles/application/use-cases/list-circle-alternatives.use-case';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import { type JoinApplicant } from '@src/modules/circles/domain/services/join-eligibility';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import {
  assignmentResolver,
  currenciesResolver,
  cycleSettingsResolver,
  ELIGIBLE,
  frozenPrice,
  joinConfigsFor,
  TEST_CURRENCIES,
} from '@test/support/join-circle.fixture';

const pen = (major: number) => Money.of(major * 100, 'PEN');
const ANA = { userId: 'ana' };
/** 15 de octubre de 2026 en Lima: las juntas de noviembre todavía admiten miembros. */
const NOW = new Date('2026-10-15T15:00:00Z');

/** El pozo de las pruebas: 30.000 reparte exacto en 6, 10 y 12, las tres duraciones ofrecidas. */
const PAYOUT = pen(30_000);

function setup(applicant: JoinApplicant = ELIGIBLE) {
  const circles = new InMemoryCircleRepository();
  const useCase = new ListCircleAlternativesUseCase(
    joinConfigsFor(TEST_CURRENCIES),
    circles,
    assignmentResolver(),
    cycleSettingsResolver({ dueDay: 5 }),
    currenciesResolver(TEST_CURRENCIES),
    { applicantFor: () => Promise.resolve(applicant) },
    new TestClock(NOW),
  );
  const addCircle = (
    id: string,
    props: {
      payout?: Money;
      turns?: number;
      startsOn?: Period;
      members?: string[];
      cadence?: Cadence;
    } = {},
  ) => {
    const terms = CircleTerms.create({
      payout: props.payout ?? PAYOUT,
      turns: props.turns ?? 10,
      cadence: props.cadence ?? Cadence.monthly,
      startsOn: props.startsOn ?? Period.of(2026, 11),
    });
    circles.add(
      Circle.restore({
        id,
        terms,
        memberships: (props.members ?? ['otro']).map((userId, index) => ({
          userId,
          position: index + 1,
          idempotencyKey: `k-${id}-${userId}`,
          // El precio que se congeló al unirse (COPAYNI-131): sin él, el compromiso mensual de
          // quien ya es miembro no se puede recalcular.
          price: frozenPrice(terms, index + 1),
        })),
      }),
    );
  };
  /** Lo que la persona pidió: 30.000 en 6 turnos mensuales, la cesta sin junta abierta. */
  const alternatives = () => useCase.execute(ANA, PAYOUT.amount, 6);
  return { useCase, addCircle, alternatives };
}

/** Miembros de relleno con nombres distintos: una persona ocupa un solo turno. */
const members = (count: number) => Array.from({ length: count }, (_, i) => `m${i}`);

describe('ListCircleAlternativesUseCase', () => {
  it('ofrece la junta del mismo monto en otra duración', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('de-10', { turns: 10, members: members(3) });

    expect(await alternatives()).toEqual([
      expect.objectContaining({ circleId: 'de-10', missingMembers: 7 }),
    ]);
  });

  it('muestra la cuota de esa junta, no la de la duración pedida', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('de-12', { turns: 12 });

    // 30.000 en 12 turnos son 2.500, no los 5.000 de los 6 turnos que se pidieron.
    const [first] = await alternatives();
    expect(first?.installment.amount).toBe(pen(2_500).amount);
  });

  it('ordena de la que menos integrantes le faltan a la que más', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('le-faltan-9', { turns: 10, members: members(1) });
    addCircle('le-faltan-2', { turns: 12, members: members(10) });
    addCircle('le-faltan-6', { turns: 10, members: members(4) });

    expect((await alternatives()).map(({ circleId }) => circleId)).toEqual([
      'le-faltan-2',
      'le-faltan-6',
      'le-faltan-9',
    ]);
  });

  it('no ofrece la duración que se pidió: esa la habría encontrado el emparejamiento', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('la-pedida', { turns: 6 });

    expect(await alternatives()).toEqual([]);
  });

  it('no ofrece otro monto: estirar el pozo es el margen de emparejamiento, no esto', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('otro-monto', { turns: 10, payout: pen(30_500) });

    expect(await alternatives()).toEqual([]);
  });

  it('no ofrece otra cadencia, que el copy de la app describiría mal', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('semanal', { turns: 10, cadence: Cadence.weekly });

    expect(await alternatives()).toEqual([]);
  });

  it('no ofrece una duración que su configuración no admite', async () => {
    const { addCircle, alternatives } = setup();
    // 8 no está en durationOptions [6, 10, 12], aunque 30.000 reparta exacto en ocho.
    addCircle('de-8', { turns: 8 });

    expect(await alternatives()).toEqual([]);
  });

  it('no ofrece una junta cuya cuota pasa el límite mensual (COPAYNI-110)', async () => {
    // Su límite admite los 2.500 de la junta de 12 turnos, pero no los 3.000 de la de 10.
    const { addCircle, alternatives } = setup({ ...ELIGIBLE, monthlyPayInLimit: pen(2_800) });
    addCircle('de-10', { turns: 10 });
    addCircle('de-12', { turns: 12 });

    expect((await alternatives()).map(({ circleId }) => circleId)).toEqual(['de-12']);
  });

  it('descuenta lo que ya paga en sus otras juntas antes de ofrecer', async () => {
    const { addCircle, alternatives } = setup({ ...ELIGIBLE, monthlyPayInLimit: pen(3_000) });
    // Ya está en una junta de 30.000 en 12 turnos: paga 2.500 al mes desde noviembre.
    addCircle('la-suya', { turns: 12, members: ['ana'] });
    // Sumarle los 2.500 de otra junta de 12 pasa el límite; no se le ofrece.
    addCircle('de-12', { turns: 12 });

    expect(await alternatives()).toEqual([]);
  });

  it('sin ninguna junta compatible devuelve la lista vacía', async () => {
    const { alternatives } = setup();
    expect(await alternatives()).toEqual([]);
  });

  it('no se ofrece a sí misma una junta en la que la persona ya está', async () => {
    const { addCircle, alternatives } = setup();
    addCircle('ya-dentro', { turns: 10, members: ['ana', 'otro'] });

    expect(await alternatives()).toEqual([]);
  });
});
