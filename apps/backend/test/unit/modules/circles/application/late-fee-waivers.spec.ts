import { staffApprovalResolver } from '@test/support/join-circle.fixture';
import {
  type DelinquencyWaiver,
  type DelinquencyWaiversPort,
} from '@src/modules/circles/application/ports/delinquency-waivers.port';
import {
  type ApprovalsFilter,
  type StaffApprovalsPort,
} from '@src/modules/circles/application/ports/staff-approvals.port';
import {
  type DelinquencyQueryPort,
  type StoredDebt,
} from '@src/modules/circles/application/use-cases/admin-delinquency.use-cases';
import {
  DecideLateFeeWaiverUseCase,
  ListLateFeeWaiverProposalsUseCase,
  ProposeLateFeeWaiverUseCase,
} from '@src/modules/circles/application/use-cases/late-fee-waivers.use-cases';
import { type WaiverReason } from '@src/modules/circles/domain/services/late-fee-waiver';
import {
  isLateFeeWaiver,
  type StaffActor,
  type StaffApproval,
} from '@src/modules/circles/domain/staff-approval';
import { Money } from '@src/shared/domain/value-objects/money';
import { TestClock } from '@test/support/create-test-app';

const NOW = new Date('2027-04-20T15:00:00Z');
const ANA: StaffActor = { staffId: 'ana', email: 'ana@ayni.pe' };
const LUIS: StaffActor = { staffId: 'luis', email: 'luis@ayni.pe' };
const EXPULSION = '11111111-1111-4111-8111-111111111111';
const pen = (amount: number) => Money.of(amount, 'PEN');

class InMemoryApprovals implements StaffApprovalsPort {
  readonly rows = new Map<string, StaffApproval>();
  readonly reopened: string[] = [];

  create(approval: StaffApproval): Promise<StaffApproval> {
    this.rows.set(approval.id, structuredClone(approval));
    return Promise.resolve(structuredClone(approval));
  }

  find(id: string): Promise<StaffApproval | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row ? structuredClone(row) : null);
  }

  list(filter: ApprovalsFilter) {
    const items = [...this.rows.values()]
      .filter((row) => row.action === filter.action)
      .filter((row) => !filter.status || row.status === filter.status)
      .filter((row) => row.status !== 'pending' || row.expiresAt > filter.now);
    return Promise.resolve({ items: items.slice(0, filter.limit), nextCursor: null });
  }

  decide(props: {
    id: string;
    status: 'approved' | 'rejected';
    by: StaffActor;
    at: Date;
    reason: string | null;
  }): Promise<StaffApproval | null> {
    const row = this.rows.get(props.id);
    if (!row || row.status !== 'pending' || row.expiresAt <= props.at) return Promise.resolve(null);
    Object.assign(row, {
      status: props.status,
      decidedBy: props.by,
      decidedAt: props.at,
      decisionReason: props.reason,
    });
    return Promise.resolve(structuredClone(row));
  }

  reopen(id: string): Promise<void> {
    this.reopened.push(id);
    Object.assign(this.rows.get(id)!, { status: 'pending', decidedBy: null, decidedAt: null });
    return Promise.resolve();
  }
}

class InMemoryWaivers implements DelinquencyWaiversPort {
  readonly rows: DelinquencyWaiver[] = [];
  failNext = false;

  record(waiver: {
    expulsionId: string;
    approvalId: string;
    amount: Money;
    reasonCode: WaiverReason;
    note: string | null;
  }): Promise<DelinquencyWaiver> {
    if (this.failNext) return Promise.reject(new Error('la base dijo que no'));
    // Idempotente por aprobación, como el índice único de la tabla.
    const existing = this.rows.find((row) => row.approvalId === waiver.approvalId);
    if (existing) return Promise.resolve(existing);
    const row: DelinquencyWaiver = {
      ...waiver,
      id: `w-${this.rows.length + 1}`,
      createdAt: NOW,
      approvedBy: 'luis@ayni.pe',
    };
    this.rows.push(row);
    return Promise.resolve(row);
  }

  waivedFor(expulsionId: string): Promise<Money | null> {
    const mine = this.rows.filter((row) => row.expulsionId === expulsionId);
    if (mine.length === 0) return Promise.resolve(null);
    return Promise.resolve(
      mine.reduce((sum, row) => sum.add(row.amount), Money.zero(mine[0]!.amount.currency)),
    );
  }

  listFor(expulsionId: string): Promise<DelinquencyWaiver[]> {
    return Promise.resolve(this.rows.filter((row) => row.expulsionId === expulsionId).reverse());
  }
}

const debtWith = (overrides: Partial<StoredDebt> = {}): StoredDebt => ({
  id: EXPULSION,
  circleId: 'c-1',
  member: { userId: 'u-1', name: 'Juana P.' },
  period: '2027-04',
  expelledOn: '2027-04-05',
  position: 2,
  overdue: pen(300_000),
  lateFee: pen(9_000),
  settledAt: null,
  writtenOffAt: null,
  refundFrozenAt: null,
  refundedAt: null,
  cycleState: 'finished',
  revertedAt: null,
  installmentId: null,
  retentionApplied: pen(0),
  turnTaken: false,
  paid: null,
  refund: null,
  installments: null,
  retention: pen(0),
  startsOn: '2027-01-01',
  cadence: 'monthly',
  turns: 6,
  ...overrides,
});

function setup(debt: StoredDebt | null = debtWith(), now = NOW) {
  const approvals = new InMemoryApprovals();
  const waivers = new InMemoryWaivers();
  const clock = new TestClock(now);
  const query: DelinquencyQueryPort = {
    list: () => Promise.reject(new Error('no se usa')),
    debt: (id) => Promise.resolve(debt && id === debt.id ? debt : null),
  };
  return {
    approvals,
    waivers,
    clock,
    propose: new ProposeLateFeeWaiverUseCase(
      query,
      waivers,
      approvals,
      staffApprovalResolver(72),
      clock,
    ),
    list: new ListLateFeeWaiverProposalsUseCase(approvals, clock),
    decide: new DecideLateFeeWaiverUseCase(approvals, waivers, query, clock),
  };
}

const proposal = (amount = 9_000) => ({
  expulsionId: EXPULSION,
  amount,
  reasonCode: 'gateway_failure',
  note: '  La pasarela devolvió timeout  ',
  staff: ANA,
});

describe('ProposeLateFeeWaiverUseCase', () => {
  it('deja la propuesta pendiente, sin tocar la deuda, y vence a las 72 horas', async () => {
    const { propose, waivers } = setup();
    const approval = await propose.execute(proposal());
    expect(approval).toMatchObject({
      status: 'pending',
      action: 'delinquency.late_fee_waiver',
      payload: {
        expulsionId: EXPULSION,
        amount: 9_000,
        currency: 'PEN',
        reasonCode: 'gateway_failure',
        note: 'La pasarela devolvió timeout',
      },
      proposedBy: ANA,
      expiresAt: new Date('2027-04-23T15:00:00Z'),
    });
    // Nada condonado todavía: la deuda sigue entera hasta que otra persona apruebe.
    expect(waivers.rows).toEqual([]);
  });

  it('acepta una condonación parcial y guarda la nota vacía como null', async () => {
    const { propose } = setup();
    const approval = await propose.execute({ ...proposal(3_000), note: '   ' });
    expect(approval.payload).toMatchObject({ amount: 3_000, note: null });
  });

  it('rechaza más que el cargo aplicado', async () => {
    const { propose } = setup();
    await expect(propose.execute(proposal(9_001))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { amount: 'exceeds_late_fee', available: '9000' },
    });
  });

  it('descuenta lo ya condonado del techo', async () => {
    const { propose, decide, approvals } = setup();
    const first = await propose.execute(proposal(6_000));
    await decide.execute({ id: first.id, decision: 'approved', reason: null, staff: LUIS });
    expect(approvals.rows.get(first.id)!.status).toBe('approved');

    await expect(propose.execute(proposal(3_001))).rejects.toMatchObject({
      details: { amount: 'exceeds_late_fee', available: '3000' },
    });
    await expect(propose.execute(proposal(3_000))).resolves.toMatchObject({ status: 'pending' });
  });

  it('no admite dos propuestas pendientes sobre la misma deuda', async () => {
    const { propose } = setup();
    await propose.execute(proposal(1_000));
    await expect(propose.execute(proposal(1_000))).rejects.toMatchObject({
      code: 'WAIVER_PROPOSAL_PENDING',
    });
  });

  it('valida el motivo y el importe, y exige que la deuda exista y siga abierta', async () => {
    const { propose } = setup();
    await expect(propose.execute({ ...proposal(), reasonCode: 'porque-si' })).rejects.toMatchObject(
      { details: { reasonCode: 'invalid' } },
    );
    await expect(propose.execute(proposal(1.5))).rejects.toMatchObject({
      details: { amount: 'invalid' },
    });
    await expect(propose.execute({ ...proposal(), expulsionId: 'otra' })).rejects.toMatchObject({
      code: 'DEBT_NOT_FOUND',
    });

    const settled = setup(debtWith({ settledAt: new Date('2027-05-01T00:00:00Z') }));
    await expect(settled.propose.execute(proposal())).rejects.toMatchObject({
      code: 'DEBT_ALREADY_SETTLED',
    });
  });
});

describe('DecideLateFeeWaiverUseCase', () => {
  it('al aprobar registra la condonación con su motivo y su aprobador', async () => {
    const { propose, decide, waivers } = setup();
    const pending = await propose.execute(proposal(9_000));
    const decided = await decide.execute({
      id: pending.id,
      decision: 'approved',
      reason: null,
      staff: LUIS,
    });
    expect(decided).toMatchObject({ status: 'approved', decidedBy: LUIS });
    expect(waivers.rows).toEqual([
      expect.objectContaining({
        expulsionId: EXPULSION,
        approvalId: pending.id,
        amount: pen(9_000),
        reasonCode: 'gateway_failure',
        approvedBy: 'luis@ayni.pe',
      }),
    ]);
  });

  it('reintentar la misma aprobación no crea una segunda condonación', async () => {
    const { propose, decide, waivers } = setup();
    const pending = await propose.execute(proposal(9_000));
    await decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS });
    // El segundo intento ya no encuentra una pendiente: la propuesta es la clave.
    await expect(
      decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING', details: { status: 'approved' } });
    expect(waivers.rows).toHaveLength(1);
  });

  it('quien propuso no puede aprobar ni rechazar', async () => {
    const { propose, decide, waivers } = setup();
    const pending = await propose.execute(proposal());
    await expect(
      decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: ANA }),
    ).rejects.toMatchObject({ code: 'APPROVAL_SELF_DECISION' });
    await expect(
      decide.execute({
        id: pending.id,
        decision: 'approved',
        reason: null,
        staff: { staffId: 'otro-id', email: 'ANA@ayni.pe' },
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL_SELF_DECISION' });
    expect(waivers.rows).toEqual([]);
  });

  it('al rechazar guarda el motivo y no condona nada', async () => {
    const { propose, decide, waivers } = setup();
    const pending = await propose.execute(proposal());
    const decided = await decide.execute({
      id: pending.id,
      decision: 'rejected',
      reason: 'El cobro sí se intentó',
      staff: LUIS,
    });
    expect(decided).toMatchObject({
      status: 'rejected',
      decisionReason: 'El cobro sí se intentó',
    });
    expect(waivers.rows).toEqual([]);
  });

  it('si el registro falla, la propuesta vuelve a pendiente', async () => {
    const { propose, decide, waivers, approvals } = setup();
    const pending = await propose.execute(proposal());
    waivers.failNext = true;
    await expect(
      decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toThrow('la base dijo que no');
    expect(approvals.reopened).toEqual([pending.id]);
    expect(approvals.rows.get(pending.id)!.status).toBe('pending');
  });

  it('una propuesta vencida ya no se aprueba', async () => {
    const { propose } = setup();
    const pending = await propose.execute(proposal());
    const later = setup(debtWith(), new Date('2027-04-24T15:00:00Z'));
    later.approvals.rows.set(pending.id, pending);
    await expect(
      later.decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING', details: { status: 'expired' } });
  });

  it('niega la aprobación si entre tanto la deuda se saldó', async () => {
    const { propose, approvals } = setup();
    const pending = await propose.execute(proposal());
    const settled = setup(debtWith({ settledAt: new Date('2027-04-19T00:00:00Z') }));
    settled.approvals.rows.set(pending.id, approvals.rows.get(pending.id)!);
    await expect(
      settled.decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toMatchObject({ code: 'DEBT_ALREADY_SETTLED' });
    // Sigue pendiente: no se auto-rechaza, decide una persona.
    expect(settled.approvals.rows.get(pending.id)!.status).toBe('pending');
  });
});

describe('ListLateFeeWaiverProposalsUseCase', () => {
  it('solo devuelve condonaciones, con el estado vencido ya resuelto', async () => {
    const { propose, list, approvals, clock } = setup();
    const pending = await propose.execute(proposal());
    approvals.rows.set('otra', { ...pending, id: 'otra', action: 'guarantee_fund.movement' });

    const page = await list.execute({ limit: 10, cursor: null });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: pending.id, status: 'pending' });
    expect(isLateFeeWaiver(page.items[0]!)).toBe(true);

    clock.set(new Date('2027-04-24T15:00:00Z'));
    const after = await list.execute({ limit: 10, cursor: null, status: 'pending' });
    // La bandeja ya no la ofrece: `list` filtra las vencidas por `now`.
    expect(after.items).toEqual([]);
  });
});
