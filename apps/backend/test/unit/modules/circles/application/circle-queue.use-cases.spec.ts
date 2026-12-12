import { Logger } from '@nestjs/common';

import {
  GetMyCircleQueueUseCase,
  type JoinCircleQueueCommand,
  type JoinCircleQueueUseCase,
  LeaveCircleQueueUseCase,
} from '@src/modules/circles/application/use-cases/circle-queue.use-cases';
import {
  IdempotencyKeyReusedError,
  SlotTakenError,
} from '@src/modules/circles/domain/entities/circle';
import { AlreadyQueuedError } from '@src/modules/circles/domain/entities/circle-queue';
import { OriginateNotAllowedError } from '@src/modules/circles/domain/services/originator-policy';
import { priceOf, SlotPricing } from '@src/modules/circles/domain/services/slot-pricing';
import { SlotPricingRules } from '@src/modules/circles/domain/value-objects/slot-pricing-rules';
import { NotFoundError } from '@src/shared/errors/app-error';
import { Money } from '@src/shared/domain/value-objects/money';
import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleQueueRepository } from '@test/support/in-memory-circle-queue.repository';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import {
  assignmentResolver,
  createCircleQueueUseCase,
  ELIGIBLE,
  JOIN_NOW,
  pricingResolver,
  TEST_PRICING,
  TEST_TERMS_VERSION,
} from '@test/support/join-circle.fixture';

// La traza de la cola es ruidosa —una línea por espera y otra por nacimiento— y aquí no se
// comprueba: se calla, como en las demás pruebas que pasan por el caso de uso.
beforeAll(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterAll(() => jest.restoreAllMocks());

/** 6.000 PEN en 6 turnos: cuota base de 1.000 PEN, y el pozo se divide exacto. */
const PAYOUT = Money.of(600_000, 'PEN');
const TURNS = 6;

type Options = Parameters<typeof createCircleQueueUseCase>[2];

function setup(options: Options = {}) {
  const circles = new InMemoryCircleRepository();
  const queues = new InMemoryCircleQueueRepository(circles);
  // Un reloj que avanza entre peticiones: el orden de llegada a la cola es lo que decide quién
  // abrió la cesta, y con un reloj fijo todas las esperas compartirían el instante.
  const clock = new TestClock(JOIN_NOW);
  return {
    circles,
    queues,
    clock,
    useCase: createCircleQueueUseCase(circles, queues, { clock, ...options }),
  };
}

const command = (
  userId: string,
  position: number,
  overrides: Partial<JoinCircleQueueCommand> = {},
): JoinCircleQueueCommand => ({
  userId,
  payoutAmount: PAYOUT.amount,
  months: TURNS,
  position,
  idempotencyKey: `key-${userId}`,
  termsVersion: TEST_TERMS_VERSION,
  ...overrides,
});

/** Apunta a `u1`…`u{count}` en los turnos 1..count y devuelve la última respuesta. */
async function fill(useCase: JoinCircleQueueUseCase, count: number, clock?: TestClock) {
  let last = await useCase.execute(command('u1', 1));
  for (let position = 2; position <= count; position += 1) {
    clock?.advanceSeconds(60);
    last = await useCase.execute(command(`u${position}`, position));
  }
  return last;
}

/**
 * La cola de una cesta (COPAYNI-157): la junta nace con todos sus integrantes.
 *
 * Lo que se fija aquí es el comportamiento que el ticket pide y que el modo anterior no da:
 * mientras la cola no está completa **no existe ninguna junta**, y cuando se completa existe una
 * con una persona por turno, sus precios congelados y su originadora registrada.
 */
describe('JoinCircleQueueUseCase (COPAYNI-157)', () => {
  it('con el modo immediate la cola no existe', async () => {
    const { useCase, queues } = setup({ assignment: { originationMode: 'immediate' } });

    await expect(useCase.execute(command('ana', 1))).rejects.toMatchObject({
      code: 'CIRCLE_QUEUE_DISABLED',
    });
    expect(queues.size).toBe(0);
  });

  it('apuntarse reserva el turno y no crea ninguna junta', async () => {
    const { useCase, circles, queues } = setup();

    const result = await useCase.execute(command('ana', 3));

    expect(result).toMatchObject({ status: 'waiting', circleId: null, position: 3, created: true });
    expect(result.missing).toBe(5);
    expect(result.availablePositions).toEqual([1, 2, 4, 5, 6]);
    // El corazón del ticket: no hay una junta de una persona esperando a llenarse.
    expect(circles.size).toBe(0);
    expect(queues.size).toBe(1);
    // Los términos son indicativos: el arranque que tendría si naciera hoy (15/10 en Lima).
    expect(result.terms.startsOn.toString()).toBe('2026-11-01');
    expect(result.quote.installments).toHaveLength(TURNS);
  });

  it('la junta nace con todos sus integrantes cuando la cola se completa', async () => {
    const { useCase, circles, clock } = setup();

    const fifth = await fill(useCase, 5, clock);
    expect(fifth).toMatchObject({ status: 'waiting', circleId: null, missing: 1 });
    expect(circles.size).toBe(0);

    const sixth = await useCase.execute(command('u6', 6));

    expect(sixth.status).toBe('born');
    expect(sixth.circleId).not.toBeNull();
    expect(sixth.missing).toBe(0);
    expect(circles.size).toBe(1);

    const circle = await circles.findById(sixth.circleId!);
    const members = [...(circle?.memberships ?? [])].sort((a, b) => a.position - b.position);
    expect(members.map(({ userId, position }) => [userId, position])).toEqual([
      ['u1', 1],
      ['u2', 2],
      ['u3', 3],
      ['u4', 4],
      ['u5', 5],
      ['u6', 6],
    ]);
    // Cada uno con su precio congelado (COPAYNI-55) y la versión que aceptó (COPAYNI-86).
    expect(circle?.memberships.every(({ price, termsVersion }) => price && termsVersion)).toBe(
      true,
    );
    // Y la originadora es quien abrió la cesta, que es a quien se le pidió el perfil.
    expect(circles.originatorOf(sixth.circleId!)).toBe('u1');
  });

  it('el precio se congela al nacer la junta, no al apuntarse', async () => {
    const { circles, queues, clock } = setup();
    const antes = createCircleQueueUseCase(circles, queues, { clock });
    // Una versión publicada mientras la cola espera: la admin fee sube de 1.200 a 2.000 bps.
    const despues = createCircleQueueUseCase(circles, queues, {
      clock,
      pricing: new SlotPricing(
        SlotPricingRules.create({
          fastestShareBps: 2_500,
          highestShareBps: 2_500,
          maxFeeBps: 1_000,
          maxDiscountBps: 500,
          adminFeeBps: 2_000,
          adminFeeMode: 'added_to_installments',
        }),
      ),
    });

    await fill(antes, 5, clock);
    clock.advanceSeconds(60);
    const born = await despues.execute(command('u6', 6));

    const circle = await circles.findById(born.circleId!);
    const first = circle!.memberships.find(({ position }) => position === 2)!;
    // Quien se apuntó primero se lleva el precio del día del nacimiento, no el que vio al
    // apuntarse: la cola no congela nada, y por eso lo que se le muestra mientras espera es
    // indicativo.
    expect(first.price?.adminFee.amount).not.toBe(
      priceOf(TEST_PRICING.quote(circle!.terms, 2)).adminFee.amount,
    );
  });

  it('un reintento con la misma clave responde la espera que ya existe', async () => {
    const { useCase, queues } = setup();
    const first = await useCase.execute(command('ana', 3));

    const retry = await useCase.execute(command('ana', 3));

    expect(retry).toMatchObject({ status: 'waiting', position: 3, created: false });
    expect(retry.missing).toBe(first.missing);
    expect(queues.size).toBe(1);
  });

  it('la misma clave con otros datos se rechaza', async () => {
    const { useCase } = setup();
    await useCase.execute(command('ana', 3));

    await expect(useCase.execute(command('ana', 4))).rejects.toThrow(IdempotencyKeyReusedError);
  });

  it('un turno que ya espera otra persona no se puede reservar', async () => {
    const { useCase } = setup();
    await useCase.execute(command('ana', 3));

    await expect(useCase.execute(command('beto', 3))).rejects.toThrow(SlotTakenError);
  });

  it('quien ya espera en una cola no se apunta a otra cesta', async () => {
    const { useCase } = setup();
    await useCase.execute(command('ana', 3));

    // Otra cesta: el mismo pozo en 10 turnos. El límite de pay-in es mensual y de la persona, así
    // que dos colas que se completaran el mismo día podrían comprometerla de más.
    await expect(
      useCase.execute(command('ana', 2, { months: 10, idempotencyKey: 'key-ana-2' })),
    ).rejects.toThrow(AlreadyQueuedError);
  });

  it('el perfil para originar se le pide a quien abre la cesta, no a quien llega después', async () => {
    const { circles, queues } = setup();
    // Sin historial de pago no se puede abrir una cesta (COPAYNI-153).
    const sinHistorial = createCircleQueueUseCase(circles, queues, { installments: [] });
    await expect(sinHistorial.execute(command('ana', 1))).rejects.toThrow(OriginateNotAllowedError);

    const habilitada = createCircleQueueUseCase(circles, queues);
    await habilitada.execute(command('ana', 1));

    // Y ahora la misma persona sin historial sí puede entrar: se está uniendo, no originando.
    await expect(sinHistorial.execute(command('beto', 2))).resolves.toMatchObject({
      status: 'waiting',
    });
  });

  it('al nacer, a quien ya no cumple los requisitos se le libera la espera y la junta no nace', async () => {
    const sinIdentidad = new Set<string>();
    const { useCase, circles, queues, clock } = setup({
      applicantFor: (userId) =>
        Promise.resolve(
          sinIdentidad.has(userId) ? { ...ELIGIBLE, identityVerified: false } : ELIGIBLE,
        ),
    });

    await fill(useCase, 5, clock);
    clock.advanceSeconds(60);
    const u3 = await queues.findByKey('u3', 'key-u3');
    // Entre apuntarse y completarse la cola, u3 deja de ser elegible.
    sinIdentidad.add('u3');

    const sixth = await useCase.execute(command('u6', 6));

    // La junta no nace: tiene que nacer completa, así que el turno 3 vuelve a quedar libre.
    expect(circles.size).toBe(0);
    expect(sixth).toMatchObject({ status: 'waiting', circleId: null, missing: 1 });
    expect(sixth.availablePositions).toEqual([3]);
    expect(queues.outcomeOf(u3!.id)).toBe('released');
    expect(queues.reasonOf(u3!.id)).toBe('not_eligible');
  });
});

describe('LeaveCircleQueueUseCase y GetMyCircleQueueUseCase (COPAYNI-157)', () => {
  const myQueueUseCase = (
    circles: InMemoryCircleRepository,
    queues: InMemoryCircleQueueRepository,
  ): GetMyCircleQueueUseCase =>
    new GetMyCircleQueueUseCase(
      queues,
      circles,
      pricingResolver(),
      assignmentResolver({ originationMode: 'queue' }),
      new TestClock(JOIN_NOW),
    );

  it('salir de la cola libera el turno para otra persona', async () => {
    const { useCase, circles, queues } = setup();
    await useCase.execute(command('ana', 3));
    const leave = new LeaveCircleQueueUseCase(queues);

    await leave.execute('ana');

    expect(await myQueueUseCase(circles, queues).execute('ana')).toBeNull();
    await expect(useCase.execute(command('beto', 3))).resolves.toMatchObject({ position: 3 });
    // Salir dos veces no deja nada a medias: ya no hay ninguna espera que liberar.
    await expect(leave.execute('ana')).rejects.toThrow(NotFoundError);
  });

  it('la cesta mide con el perfil público aunque la privada esté relajada (COPAYNI-168)', async () => {
    /*
     * La relajación de la junta privada se apoya en que el originador elige a los miembros y los
     * miembros lo conocen. En una cesta no los elige nadie: junta a desconocidos que coincidieron
     * en condiciones. Por eso la cola pasa `public` escrito, y esta prueba es lo que impide que
     * alguien lo cambie por «la visibilidad de la junta que va a nacer» sin darse cuenta de que esa
     * junta no la invitó nadie.
     */
    const { useCase, queues } = setup({
      applicant: { ...ELIGIBLE, incomeDeclared: false },
      trust: {
        fastestMinCompletedCircles: { public: 0, private: 0 },
        lowestFeesRequiresIncome: { public: true, private: false },
      },
    });

    // El puesto 3 de 6 es intermedio: el que pide el comprobante de ingresos.
    await expect(useCase.execute(command('ana', 3))).rejects.toMatchObject({
      code: 'SLOT_NOT_ALLOWED',
      details: { reason: 'income_required' },
    });
    expect(queues.size).toBe(0);
  });

  it('la cola propia dice cuánto falta, y deja de verse cuando la junta nace', async () => {
    const { useCase, circles, queues, clock } = setup();
    const mine = myQueueUseCase(circles, queues);
    await fill(useCase, 5, clock);

    expect(await mine.execute('u3')).toMatchObject({
      status: 'waiting',
      position: 3,
      missing: 1,
      created: false,
    });
    expect(await mine.execute('nadie')).toBeNull();

    await useCase.execute(command('u6', 6));

    // Nacida la junta, lo que hay que mostrar es la junta y no la cola.
    expect(await mine.execute('u3')).toBeNull();
  });
});
