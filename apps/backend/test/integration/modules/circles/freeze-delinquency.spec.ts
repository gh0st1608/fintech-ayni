import { randomUUID } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { type DataSource } from 'typeorm';

import { type ContributionsPort } from '@src/modules/circles/application/ports/cycle-payments.port';
import { AdvanceCircleCyclesUseCase } from '@src/modules/circles/application/use-cases/advance-circle-cycles.use-case';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import { type DelinquencyPolicy } from '@src/modules/circles/domain/entities/circle-cycle';
import { priceOf } from '@src/modules/circles/domain/services/slot-pricing';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { FakeCyclePayments } from '@src/modules/circles/infrastructure/payments/cycle-payments';
import { CircleMembershipEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-membership.entity';
import { CircleEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle.entity';
import { TypeOrmCircleCycleRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle-cycle.repository';
import { TypeOrmCircleRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle.repository';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import {
  cycleSettingsResolver,
  pricingResolver,
  TEST_DELINQUENCY,
  TEST_FUND_SHARE_BPS,
  TEST_PRICING,
} from '@test/support/join-circle.fixture';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const MONTHS = 6;
/** Lima es UTC-5: las 17:00 UTC son mediodía del día indicado. */
const at = (date: string) => new Date(`${date}T17:00:00Z`);

/** Una política distinta de la de hoy: el triple de mora y un día más de gracia. */
const CHANGED: DelinquencyPolicy = { graceDays: 4, lateFeeBps: 900, refundPenaltyBps: 1_000 };

/**
 * La política de mora congelada en la junta (COPAYNI-130), contra PostgreSQL real.
 *
 * Es el prerrequisito del grupo B de los parámetros versionados (COPAYNI-129): mientras la mora se
 * resuelva contra la configuración en cada corrida, el primer cambio que publique finanzas
 * recalcula el cargo de cuotas ya vencidas y contradice el pagaré que el miembro firmó.
 *
 * Tiene que probarse aquí y no en una unitaria porque el congelado vive en el `COALESCE` del
 * `UPDATE`: es la base la que garantiza que se escriba una sola vez. «Cambiar la configuración»
 * se representa levantando la tarea con otra política, que es lo que hace un despliegue.
 */
describe('La política de mora se congela en la junta (COPAYNI-130)', () => {
  let dataSource: DataSource;
  let circles: TypeOrmCircleRepository;
  let cycles: TypeOrmCircleCycleRepository;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    dataSource = await openTestDatabase([CircleEntity, CircleMembershipEntity]);
    circles = new TypeOrmCircleRepository(
      dataSource.getRepository(CircleEntity),
      dataSource.getRepository(CircleMembershipEntity),
    );
    cycles = new TypeOrmCircleCycleRepository(dataSource.getRepository(CircleEntity));
  });

  afterAll(async () => {
    await dataSource.destroy();
    jest.restoreAllMocks();
  });

  /** Una junta llena de 6 turnos, con el precio congelado de cada miembro. */
  async function fullCircle(startsOn = Period.of(2026, 11)) {
    const id = randomUUID();
    const terms = CircleTerms.create({
      payout: Money.of(600_000, 'PEN'),
      months: MONTHS,
      startsOn,
    });
    const members = [];
    for (let position = 1; position <= MONTHS; position += 1) {
      members.push({
        userId: await insertTestUser(dataSource),
        position,
        idempotencyKey: `k-${id}-${position}`,
        price: priceOf(TEST_PRICING.quote(terms, position)),
      });
    }
    await circles.create(Circle.restore({ id, terms, memberships: members }));
    return { id, members };
  }

  /** La tarea diaria con una política concreta, limitada a `circleIds`. */
  function job(
    circleIds: string[],
    delinquency: DelinquencyPolicy = TEST_DELINQUENCY,
    contributions: ContributionsPort = new FakeCyclePayments(),
  ) {
    const clock = new TestClock();
    const useCase = new AdvanceCircleCyclesUseCase(
      { listToAdvance: () => Promise.resolve(circleIds), withLock: cycles.withLock.bind(cycles) },
      pricingResolver(TEST_PRICING),
      cycleSettingsResolver({
        dueDay: 5,
        timeZone: 'America/Lima',
        delinquency,
        fundFeeShareBps: TEST_FUND_SHARE_BPS,
        startApprovalDays: 7,
      }),
      contributions,
      new FakeCyclePayments(),
      clock,
    );
    return (date: string) => {
      clock.set(at(date));
      return useCase.execute();
    };
  }

  const frozenOf = async (circleId: string) => {
    const [row] = await dataSource.query<
      { grace: number | null; fee: number | null; penalty: number | null }[]
    >(
      `SELECT delinquency_grace_days AS grace, delinquency_late_fee_bps AS fee,
              delinquency_refund_penalty_bps AS penalty
         FROM circles WHERE id = $1`,
      [circleId],
    );
    return row!;
  };

  it('una junta que todavía reúne miembros no la tiene fijada', async () => {
    const { id } = await fullCircle(Period.of(2027, 6));

    expect(await frozenOf(id)).toEqual({ grace: null, fee: null, penalty: null });
  });

  it('al pasar a aportar queda registrada con los valores vigentes en ese momento', async () => {
    const { id } = await fullCircle();
    await job([id])('2026-11-05');

    expect(await frozenOf(id)).toEqual({
      grace: TEST_DELINQUENCY.graceDays,
      fee: TEST_DELINQUENCY.lateFeeBps,
      penalty: TEST_DELINQUENCY.refundPenaltyBps,
    });
  });

  it('un cambio posterior de la configuración no altera una junta ya fijada', async () => {
    const { id } = await fullCircle();
    await job([id])('2026-11-05');

    // El despliegue siguiente trae otra política; la junta ya arrancó con la anterior.
    await job([id], CHANGED)('2026-12-05');

    expect(await frozenOf(id)).toEqual({
      grace: TEST_DELINQUENCY.graceDays,
      fee: TEST_DELINQUENCY.lateFeeBps,
      penalty: TEST_DELINQUENCY.refundPenaltyBps,
    });
  });

  it('y el cargo por mora que se cobra sigue siendo el de entonces, no el nuevo', async () => {
    const { id, members } = await fullCircle();
    const defaulter = members[3]!;
    const failing: ContributionsPort = {
      collect: (installment) =>
        Promise.resolve(installment.userId === defaulter.userId ? 'failed' : 'paid'),
    };

    // Arranca con la política de hoy: 3 días de gracia y 3 % de mora.
    await job([id], TEST_DELINQUENCY, failing)('2026-11-05');
    // Y el resto del mes corre con la política nueva, que cobraría el 9 % y daría un día más.
    const changed = job([id], CHANGED, failing);
    for (const date of ['2026-11-08', '2026-11-09', '2026-11-09']) await changed(date);

    const installment = defaulter.price.installments[0]!;
    const [expulsion] = await dataSource.query<
      { late_fee: number; expelled_on: string; refund: number }[]
    >(
      `SELECT late_fee_amount::int AS late_fee, refund_amount::int AS refund,
              to_char(expelled_on, 'YYYY-MM-DD') AS expelled_on
         FROM circle_expulsions WHERE circle_id = $1`,
      [id],
    );
    // 3 % de la cuota, la congelada, y no el 9 % de la política nueva.
    expect(expulsion?.late_fee).toBe(installment.percentage(TEST_DELINQUENCY.lateFeeBps).amount);
    expect(expulsion?.late_fee).not.toBe(installment.percentage(CHANGED.lateFeeBps).amount);
    // Y la gracia también es la de entonces: con 4 días no lo habrían expulsado el día 9.
    expect(expulsion?.expelled_on).toBe('2026-11-09');
  });

  it('una junta que arranca después del cambio usa la política nueva', async () => {
    const { id } = await fullCircle();
    await job([id], CHANGED)('2026-11-05');

    expect(await frozenOf(id)).toEqual({
      grace: CHANGED.graceDays,
      fee: CHANGED.lateFeeBps,
      penalty: CHANGED.refundPenaltyBps,
    });
  });

  it('una junta en curso sin política fijada se rellena en su siguiente corrida', async () => {
    // Es el caso de las juntas que ya existían: la migración no las rellenó, así que entran a la
    // corrida con las columnas vacías y salen con los valores vigentes, que son los que ya venían
    // usando. Su comportamiento no cambia; lo que cambia es que a partir de ahí están a salvo.
    const { id } = await fullCircle();
    await job([id])('2026-11-05');
    await dataSource.query(
      `UPDATE circles SET delinquency_grace_days = NULL, delinquency_late_fee_bps = NULL,
              delinquency_refund_penalty_bps = NULL WHERE id = $1`,
      [id],
    );
    expect(await frozenOf(id)).toEqual({ grace: null, fee: null, penalty: null });

    await job([id])('2026-12-05');

    expect(await frozenOf(id)).toEqual({
      grace: TEST_DELINQUENCY.graceDays,
      fee: TEST_DELINQUENCY.lateFeeBps,
      penalty: TEST_DELINQUENCY.refundPenaltyBps,
    });
  });

  it('una expulsión en marcha no reduce la junta ni recotiza a los que siguen', async () => {
    // El otro lado de la frontera que fijó el PO el 3 de diciembre de 2026: una junta que ya
    // aporta no cambia de parámetros por nada. La expulsión no la reduce —deja el turno como
    // vacante que cubre el fondo (COPAYNI-58 y 59)—, así que ni las condiciones ni el precio de
    // los que siguen se tocan, aunque la configuración haya cambiado entre corridas.
    const { id, members } = await fullCircle();
    const defaulter = members[3]!;
    const failing: ContributionsPort = {
      collect: (installment) =>
        Promise.resolve(installment.userId === defaulter.userId ? 'failed' : 'paid'),
    };
    await job([id], TEST_DELINQUENCY, failing)('2026-11-05');
    const changed = job([id], CHANGED, failing);
    for (const date of ['2026-11-08', '2026-11-09', '2026-11-09']) await changed(date);

    const [circle] = await dataSource.query<{ turns: number; payout: string }[]>(
      'SELECT turns, payout_amount::text AS payout FROM circles WHERE id = $1',
      [id],
    );
    expect(circle).toEqual({ turns: MONTHS, payout: '600000' });
    // Y cada superviviente conserva el precio con el que aceptó, turno incluido.
    const stored = await dataSource.query<
      { position: number; price: { installments: number[] } }[]
    >(
      `SELECT position, price FROM circle_memberships
        WHERE circle_id = $1 AND expelled_at IS NULL ORDER BY position`,
      [id],
    );
    expect(stored.map(({ position }) => position)).toEqual([1, 2, 3, 5, 6]);
    for (const row of stored) {
      const original = members.find(({ position }) => position === row.position)!;
      expect(row.price.installments).toEqual(
        original.price.installments.map(({ amount }) => amount),
      );
    }
  });

  it('la base no admite media política congelada', async () => {
    const { id } = await fullCircle();

    await expect(
      dataSource.query(`UPDATE circles SET delinquency_grace_days = 3 WHERE id = $1`, [id]),
    ).rejects.toThrow(/ck_circles_delinquency_complete/);
  });
});
