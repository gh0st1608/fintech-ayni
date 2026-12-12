import { randomUUID } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { type DataSource } from 'typeorm';

import { AdvanceCircleCyclesUseCase } from '@src/modules/circles/application/use-cases/advance-circle-cycles.use-case';
import { OpenAgreementsUseCase } from '@src/modules/agreements/application/agreements.use-cases';
import { SqlAgreementsRepository } from '@src/modules/agreements/infrastructure/sql-agreements.repository';
import { type MembershipAgreementsPort } from '@src/modules/circles/application/ports/membership-agreements.port';
import { Circle } from '@src/modules/circles/domain/entities/circle';
import { type DelinquencyPolicy } from '@src/modules/circles/domain/entities/circle-cycle';
import { priceOf } from '@src/modules/circles/domain/services/slot-pricing';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { FakeCyclePayments } from '@src/modules/circles/infrastructure/payments/cycle-payments';
import { CircleMembershipEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-membership.entity';
import { CircleEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle.entity';
import { SqlStartProposalsRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-start-proposals.repository';
import { TypeOrmCircleCycleRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle-cycle.repository';
import { TypeOrmCircleRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle.repository';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { TestClock } from '@test/support/create-test-app';
import {
  agreementSettingsResolver,
  cycleSettingsResolver,
  pricingResolver,
  TEST_DELINQUENCY,
  TEST_FUND_SHARE_BPS,
  TEST_PRICING,
} from '@test/support/join-circle.fixture';
import { type CircleVisibility } from '@src/modules/circles/domain/value-objects/circle-visibility';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

/** Lima es UTC-5: las 17:00 UTC son mediodía del día indicado. */
const at = (date: string) => new Date(`${date}T17:00:00Z`);

/** Aprobación del inicio contra PostgreSQL (COPAYNI-62). */
describe('aprobación del inicio de un círculo incompleto', () => {
  let dataSource: DataSource;
  let circles: TypeOrmCircleRepository;
  let cycles: TypeOrmCircleCycleRepository;
  let proposals: SqlStartProposalsRepository;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    dataSource = await openTestDatabase([CircleEntity, CircleMembershipEntity]);
    circles = new TypeOrmCircleRepository(
      dataSource.getRepository(CircleEntity),
      dataSource.getRepository(CircleMembershipEntity),
    );
    cycles = new TypeOrmCircleCycleRepository(dataSource.getRepository(CircleEntity));
    proposals = new SqlStartProposalsRepository(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    jest.restoreAllMocks();
  });

  /** 6 turnos con cuota base de 1.000; ocupados los de `positions`. */
  async function partialCircle(positions: number[], visibility?: CircleVisibility) {
    const id = randomUUID();
    const terms = CircleTerms.create({
      payout: Money.of(600_000, 'PEN'),
      months: 6,
      startsOn: Period.of(2026, 11),
    });
    const members = [];
    for (const position of positions) {
      members.push({
        userId: await insertTestUser(dataSource),
        position,
        idempotencyKey: `k-${id}-${position}`,
        price: priceOf(TEST_PRICING.quote(terms, position)),
      });
    }
    await circles.create(Circle.restore({ id, terms, memberships: members, visibility }));
    return { id, members };
  }

  function job(circleId: string, delinquency: DelinquencyPolicy = TEST_DELINQUENCY) {
    const clock = new TestClock();
    const payments = new FakeCyclePayments();
    const useCase = new AdvanceCircleCyclesUseCase(
      { listToAdvance: () => Promise.resolve([circleId]), withLock: cycles.withLock.bind(cycles) },
      pricingResolver(TEST_PRICING),
      cycleSettingsResolver({
        dueDay: 5,
        timeZone: 'America/Lima',
        delinquency,
        fundFeeShareBps: TEST_FUND_SHARE_BPS,
        startApprovalDays: 7,
      }),
      payments,
      payments,
      clock,
      undefined,
      // El puerto real de acuerdos sobre esta misma base: lo que se prueba es la re-emisión
      // (COPAYNI-130), y eso vive en el SQL de `reissue`.
      agreementsPort(),
    );
    return (date: string) => {
      clock.set(at(date));
      return useCase.execute();
    };
  }

  /** `reissueFor` contra PostgreSQL; el resto no estorba a estas pruebas. */
  function agreementsPort(): MembershipAgreementsPort {
    const open = new OpenAgreementsUseCase(
      new SqlAgreementsRepository(dataSource),
      agreementSettingsResolver(48),
      { now: () => new Date() },
    );
    return {
      openFor: () => Promise.resolve(),
      reissueFor: (props) =>
        open.reissue({
          userId: props.userId,
          circleId: props.circleId,
          position: props.position,
          data: { ...props.terms },
        }),
      signedFor: () => Promise.resolve(true),
      hasUnsigned: () => Promise.resolve(false),
      expire: () => Promise.resolve([]),
    };
  }

  const circleRow = async (id: string) => {
    const [row] = await dataSource.query<
      { cycle_state: string; months: number; payout_amount: string; starts_on: string }[]
    >(
      // La columna pasó a llamarse `turns` con la contracción (COPAYNI-109); lo que la prueba
      // comprueba es el número de turnos, que no cambia.
      `SELECT cycle_state, turns AS months, payout_amount::text AS payout_amount,
              to_char(starts_on, 'YYYY-MM') AS starts_on
         FROM circles WHERE id = $1`,
      [id],
    );
    return row!;
  };

  const memberships = (id: string) =>
    dataSource.query<{ user_id: string; position: number; price: { installments: unknown[] } }[]>(
      'SELECT user_id, position, price FROM circle_memberships WHERE circle_id = $1 ORDER BY position',
      [id],
    );

  it('propone, muestra el turno nuevo y empieza con todo guardado', async () => {
    const { id, members } = await partialCircle([2, 3, 5, 6]);
    const runOn = job(id);
    await runOn('2026-11-02');

    expect((await circleRow(id)).cycle_state).toBe('approving');
    const [proposal] = await proposals.listFor(members[1]!.userId);
    expect(proposal).toMatchObject({
      circleId: id,
      round: 1,
      position: 2,
      decision: null,
      visibility: 'public',
    });
    expect(proposal?.proposed.months).toBe(4);
    expect(proposal?.proposed.payout.amount).toBe(400_000);
    expect(proposal?.respondBy.toString()).toBe('2026-11-09');

    for (const { userId } of members) await proposals.respond(id, userId, 'accepted', 1);
    await runOn('2026-11-03');

    expect(await circleRow(id)).toEqual({
      cycle_state: 'contributing',
      months: 4,
      payout_amount: '400000',
      starts_on: '2026-11',
    });
    const saved = await memberships(id);
    expect(saved.map(({ position }) => position)).toEqual([1, 2, 3, 4]);
    expect(saved.map(({ user_id }) => user_id)).toEqual(members.map(({ userId }) => userId));
    expect(saved.every(({ price }) => price.installments.length === 4)).toBe(true);
    await expect(proposals.listFor(members[0]!.userId)).resolves.toEqual([]);
  });

  it('la propuesta de una junta privada la reporta privada (COPAYNI-168)', async () => {
    /*
     * Aceptar una reducción **es** volver a tomar un turno: el círculo reducido reparte los tipos
     * de otra forma. Sin esta columna en la proyección, quien aceptara en la junta de su familia
     * sería medido con la vara de los desconocidos, y la regla relajada no llegaría a este camino.
     */
    const { id, members } = await partialCircle([2, 3, 5, 6], 'private');
    await job(id)('2026-11-02');

    const [proposal] = await proposals.listFor(members[0]!.userId);

    expect(proposal?.visibility).toBe('private');
  });

  it('quien se retira sale del círculo y los demás vuelven a decidir', async () => {
    const { id, members } = await partialCircle([1, 2, 4]);
    const runOn = job(id);
    await runOn('2026-11-02');
    await proposals.respond(id, members[0]!.userId, 'accepted', 1);
    await proposals.respond(id, members[1]!.userId, 'accepted', 1);
    await proposals.respond(id, members[2]!.userId, 'withdrawn', 1);
    await runOn('2026-11-03');

    expect((await circleRow(id)).cycle_state).toBe('approving');
    expect((await memberships(id)).map(({ user_id }) => user_id)).toEqual(
      members.slice(0, 2).map(({ userId }) => userId),
    );
    const [proposal] = await proposals.listFor(members[0]!.userId);
    expect(proposal?.proposed.months).toBe(2);
    expect(proposal?.decision).toBeNull();
    expect(proposal?.round).toBe(2);
    await expect(proposals.respond(id, members[0]!.userId, 'accepted', 1)).rejects.toMatchObject({
      code: 'START_PROPOSAL_CHANGED',
    });
    await expect(proposals.listFor(members[2]!.userId)).resolves.toEqual([]);
  });

  it('si no alcanza, cancela sin abrir cuotas', async () => {
    const { id, members } = await partialCircle([1, 2]);
    const runOn = job(id);
    await runOn('2026-11-02');
    await proposals.respond(id, members[0]!.userId, 'withdrawn', 1);
    await proposals.respond(id, members[1]!.userId, 'withdrawn', 1);
    await runOn('2026-11-03');

    expect((await circleRow(id)).cycle_state).toBe('cancelled');
    await expect(memberships(id)).resolves.toEqual([]);
    const [row] = await dataSource.query<{ total: number }[]>(
      'SELECT count(*)::int AS total FROM circle_installments WHERE circle_id = $1',
      [id],
    );
    expect(row?.total).toBe(0);
  });

  it('al arrancar reducida congela la política de mora vigente ese día (COPAYNI-130)', async () => {
    // La otra mitad de la decisión del PO del 3 de diciembre de 2026: la junta que todavía no
    // empezó arranca con los parámetros de hoy, incluida la mora. Si entre la unión y el arranque
    // cambió una disposición, los miembros están aprobando de nuevo, y aprueban lo vigente.
    const nueva: DelinquencyPolicy = { graceDays: 4, lateFeeBps: 900, refundPenaltyBps: 1_000 };
    const { id, members } = await partialCircle([1, 2, 3, 4, 5]);
    const runOn = job(id, nueva);
    await runOn('2026-11-02');
    for (const { userId } of members) await proposals.respond(id, userId, 'accepted', 1);
    await runOn('2026-11-03');

    const [row] = await dataSource.query<
      { grace: number | null; fee: number | null; penalty: number | null }[]
    >(
      `SELECT delinquency_grace_days AS grace, delinquency_late_fee_bps AS fee,
              delinquency_refund_penalty_bps AS penalty
         FROM circles WHERE id = $1`,
      [id],
    );
    expect(row).toEqual({ grace: 4, fee: 900, penalty: 1_000 });
  });

  it('al arrancar reducida vuelve a emitir contrato y pagaré, y conserva el firmado', async () => {
    // Decisión del PO del 3 de diciembre de 2026: si la junta arranca con condiciones y
    // parámetros nuevos, el documento firmado deja de describir la obligación real, así que hay
    // que re-papelar. El anterior no se corrige ni se borra: queda sustituido con su firma, que
    // registra lo que esa persona firmó ese día y fue cierto entonces.
    const { id, members } = await partialCircle([1, 2, 3, 4, 5]);
    const firmados = new Map<string, string>();
    for (const { userId } of members) {
      const agreementId = randomUUID();
      await dataSource.query(
        `INSERT INTO membership_agreements (id, user_id, circle_id, position, contract_version,
             contract_text, contract_hash, note_version, note_text, note_hash, status,
             expires_at, signed_at)
         VALUES ($1, $2, $3, 1, 'v1', 'contrato viejo', repeat('a', 64), 'v1', 'pagaré viejo',
                 repeat('b', 64), 'signed', now() + interval '2 days', now())`,
        [agreementId, userId, id],
      );
      firmados.set(userId, agreementId);
    }

    const runOn = job(id);
    await runOn('2026-11-02');
    for (const { userId } of members) await proposals.respond(id, userId, 'accepted', 1);
    await runOn('2026-11-03');

    const rows = await dataSource.query<
      { id: string; user_id: string; status: string; position: number; supersedes: string | null }[]
    >(
      `SELECT id, user_id, status, position, supersedes FROM membership_agreements
        WHERE circle_id = $1 ORDER BY user_id, status`,
      [id],
    );
    expect(rows).toHaveLength(members.length * 2);
    for (const { userId } of members) {
      const mine = rows.filter((row) => row.user_id === userId);
      const anterior = mine.find((row) => row.id === firmados.get(userId))!;
      const vigente = mine.find((row) => row.id !== firmados.get(userId))!;
      // El viejo sigue ahí, sustituido y firmado; el nuevo está pendiente de firma.
      expect(anterior.status).toBe('superseded');
      expect(vigente.status).toBe('pending');
      expect(vigente.supersedes).toBe(anterior.id);
      // Y declara el turno nuevo: con 5 de 6, los turnos se reasignan sin huecos.
      expect(vigente.position).toBeGreaterThanOrEqual(1);
      expect(vigente.position).toBeLessThanOrEqual(5);
    }
    // El documento nuevo habla del pozo reducido, no del original.
    const [nuevo] = await dataSource.query<{ note_text: string }[]>(
      `SELECT note_text FROM membership_agreements
        WHERE circle_id = $1 AND status = 'pending' LIMIT 1`,
      [id],
    );
    expect(nuevo?.note_text).not.toBe('pagaré viejo');
  });

  it('no acepta respuestas de quien no es miembro', async () => {
    const { id } = await partialCircle([1, 2]);
    await job(id)('2026-11-02');
    const stranger = await insertTestUser(dataSource);
    await expect(proposals.respond(id, stranger, 'accepted', 1)).rejects.toMatchObject({
      code: 'START_PROPOSAL_NOT_FOUND',
    });
  });
});
