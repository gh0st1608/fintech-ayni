import { Logger } from '@nestjs/common';

import { staffApprovalResolver } from '@test/support/join-circle.fixture';
import {
  type DebtWriteOff,
  type DebtWriteOffsPort,
  type RecordedWriteOff,
} from '@src/modules/circles/application/ports/debt-writeoffs.port';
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
  DecideDebtWriteOffUseCase,
  ListDebtWriteOffProposalsUseCase,
  ProposeDebtWriteOffUseCase,
} from '@src/modules/circles/application/use-cases/debt-writeoffs.use-cases';
import { type WriteOffReason } from '@src/modules/circles/domain/services/debt-writeoff';
import { type StaffActor, type StaffApproval } from '@src/modules/circles/domain/staff-approval';
import { Money } from '@src/shared/domain/value-objects/money';
import { TestClock } from '@test/support/create-test-app';

const NOW = new Date('2027-06-20T15:00:00Z');
const ANA: StaffActor = { staffId: 'ana', email: 'ana@ayni.pe' };
const LUIS: StaffActor = { staffId: 'luis', email: 'luis@ayni.pe' };
const EXPULSION = '22222222-2222-4222-8222-222222222222';
const pen = (amount: number): Money => Money.of(amount, 'PEN');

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

  /** Como el adaptador real: el plazo solo filtra cuando se pide un estado (`expired` no se guarda). */
  list(filter: ApprovalsFilter) {
    const items = [...this.rows.values()]
      .filter((row) => row.action === filter.action)
      .filter((row) => {
        if (!filter.status) return true;
        if (filter.status === 'expired') {
          return row.status === 'pending' && row.expiresAt <= filter.now;
        }
        if (filter.status === 'pending') {
          return row.status === 'pending' && row.expiresAt > filter.now;
        }
        return row.status === filter.status;
      });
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

/** Condonaciones ya aprobadas: aquí solo hacen falta para que el saldo sea el neto. */
class StubWaivers implements DelinquencyWaiversPort {
  constructor(private readonly waived: Money | null = null) {}

  record(): Promise<DelinquencyWaiver> {
    return Promise.reject(new Error('no se usa'));
  }

  waivedFor(): Promise<Money | null> {
    return Promise.resolve(this.waived);
  }

  listFor(): Promise<DelinquencyWaiver[]> {
    return Promise.resolve([]);
  }
}

class InMemoryWriteOffs implements DebtWriteOffsPort {
  readonly rows: DebtWriteOff[] = [];
  failNext = false;
  /** El saldo que la tabla cerrará: lo fija la prueba, como lo haría el `UPDATE` condicional. */
  closesAt: number | null = null;
  private closed = false;

  record(writeOff: {
    expulsionId: string;
    approvalId: string;
    amount: Money;
    reasonCode: WriteOffReason;
    note: string | null;
  }): Promise<RecordedWriteOff> {
    if (this.failNext) return Promise.reject(new Error('la base dijo que no'));
    // Idempotente por aprobación, como el índice único de la tabla.
    const existing = this.rows.find((row) => row.approvalId === writeOff.approvalId);
    if (existing) return Promise.resolve({ writeOff: existing, closedDebt: this.closed });
    const row: DebtWriteOff = {
      ...writeOff,
      id: `o-${this.rows.length + 1}`,
      createdAt: NOW,
      approvedBy: 'luis@ayni.pe',
    };
    this.rows.push(row);
    const total = this.rows.reduce((sum, item) => sum + item.amount.amount, 0);
    this.closed ||= this.closesAt !== null && total >= this.closesAt;
    return Promise.resolve({ writeOff: row, closedDebt: this.closed });
  }

  writtenOffFor(expulsionId: string): Promise<Money | null> {
    const mine = this.rows.filter((row) => row.expulsionId === expulsionId);
    if (mine.length === 0) return Promise.resolve(null);
    return Promise.resolve(
      mine.reduce((sum, row) => sum.add(row.amount), Money.zero(mine[0]!.amount.currency)),
    );
  }

  listFor(expulsionId: string): Promise<DebtWriteOff[]> {
    return Promise.resolve(this.rows.filter((row) => row.expulsionId === expulsionId).reverse());
  }
}

const debtWith = (overrides: Partial<StoredDebt> = {}): StoredDebt => ({
  id: EXPULSION,
  circleId: 'c-1',
  member: { userId: 'u-1', name: 'Juana P.' },
  period: '2027-05',
  expelledOn: '2027-05-06',
  position: 4,
  // Expulsada después de cobrar el pozo: debe sus cuotas restantes y no tiene devolución.
  overdue: pen(1_200_000),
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
  turns: 12,
  ...overrides,
});

function setup(debt: StoredDebt | null = debtWith(), options: { waived?: Money; now?: Date } = {}) {
  const approvals = new InMemoryApprovals();
  const writeOffs = new InMemoryWriteOffs();
  const waivers = new StubWaivers(options.waived ?? null);
  const clock = new TestClock(options.now ?? NOW);
  const query: DelinquencyQueryPort = {
    list: () => Promise.reject(new Error('no se usa')),
    debt: (id) => Promise.resolve(debt && id === debt.id ? debt : null),
  };
  return {
    approvals,
    writeOffs,
    clock,
    propose: new ProposeDebtWriteOffUseCase(
      query,
      waivers,
      writeOffs,
      approvals,
      staffApprovalResolver(72),
      clock,
    ),
    list: new ListDebtWriteOffProposalsUseCase(approvals, clock),
    decide: new DecideDebtWriteOffUseCase(approvals, query, waivers, writeOffs, clock),
  };
}

const proposal = (amount = 1_209_000) => ({
  expulsionId: EXPULSION,
  amount,
  reasonCode: 'unlocatable',
  note: '  Tres intentos de contacto sin respuesta  ',
  staff: ANA,
});

describe('ProposeDebtWriteOffUseCase', () => {
  it('deja la propuesta pendiente, sin tocar el saldo, y vence a las 72 horas', async () => {
    const { propose, writeOffs } = setup();
    const approval = await propose.execute(proposal());
    expect(approval).toMatchObject({
      status: 'pending',
      action: 'delinquency.debt_writeoff',
      payload: {
        expulsionId: EXPULSION,
        amount: 1_209_000,
        currency: 'PEN',
        reasonCode: 'unlocatable',
        note: 'Tres intentos de contacto sin respuesta',
      },
      proposedBy: ANA,
      expiresAt: new Date('2027-06-23T15:00:00Z'),
    });
    // Nada quitado todavía: el saldo sigue entero hasta que otra persona apruebe.
    expect(writeOffs.rows).toEqual([]);
  });

  it('acepta una quita parcial y guarda la nota vacía como null', async () => {
    const { propose } = setup();
    const approval = await propose.execute({ ...proposal(400_000), note: '   ' });
    expect(approval.payload).toMatchObject({ amount: 400_000, note: null });
  });

  it('rechaza más que el saldo pendiente', async () => {
    const { propose } = setup();
    await expect(propose.execute(proposal(1_209_001))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { amount: 'exceeds_outstanding', available: '1209000' },
    });
  });

  it('el saldo ya viene neto de lo condonado', async () => {
    // Con 9 000 de cargo condonado (COPAYNI-143), lo que queda por quitar es el capital.
    const { propose } = setup(debtWith(), { waived: pen(9_000) });
    await expect(propose.execute(proposal(1_200_001))).rejects.toMatchObject({
      details: { amount: 'exceeds_outstanding', available: '1200000' },
    });
    await expect(propose.execute(proposal(1_200_000))).resolves.toMatchObject({
      status: 'pending',
    });
  });

  it('descuenta lo ya quitado del techo', async () => {
    const { propose, decide, approvals } = setup();
    const first = await propose.execute(proposal(200_000));
    await decide.execute({ id: first.id, decision: 'approved', reason: null, staff: LUIS });
    expect(approvals.rows.get(first.id)!.status).toBe('approved');

    await expect(propose.execute(proposal(1_009_001))).rejects.toMatchObject({
      details: { amount: 'exceeds_outstanding', available: '1009000' },
    });
    await expect(propose.execute(proposal(1_009_000))).resolves.toMatchObject({
      status: 'pending',
    });
  });

  it('rechaza la quita que violaría el piso del 5 % y explica el piso', async () => {
    // Una junta que congeló el 2 %: la devolución (392 000) ya recupera más de lo que el piso
    // deja (380 000), así que la quita no puede además perdonar ese exceso.
    const { propose } = setup(
      debtWith({
        overdue: pen(300_000),
        lateFee: pen(0),
        paid: pen(400_000),
        refund: pen(392_000),
      }),
    );
    await expect(propose.execute(proposal(290_000))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { amount: 'breaches_penalty_floor', available: '288000' },
    });
    await expect(propose.execute(proposal(288_000))).resolves.toMatchObject({ status: 'pending' });
  });

  it('con la penalidad en el piso, se puede quitar la deuda entera', async () => {
    const { propose } = setup(
      debtWith({
        overdue: pen(300_000),
        lateFee: pen(0),
        paid: pen(400_000),
        refund: pen(380_000),
      }),
    );
    await expect(propose.execute(proposal(300_000))).resolves.toMatchObject({ status: 'pending' });
  });

  it('no admite dos propuestas pendientes sobre la misma deuda', async () => {
    const { propose } = setup();
    await propose.execute(proposal(1_000));
    await expect(propose.execute(proposal(1_000))).rejects.toMatchObject({
      code: 'WRITEOFF_PROPOSAL_PENDING',
    });
  });

  it('valida el motivo y el importe, y exige una deuda abierta', async () => {
    const { propose } = setup();
    await expect(propose.execute({ ...proposal(), reasonCode: 'porque-si' })).rejects.toMatchObject(
      { details: { reasonCode: 'invalid' } },
    );
    await expect(
      propose.execute({ ...proposal(), reasonCode: 'gateway_failure' }),
    ).rejects.toMatchObject({ details: { reasonCode: 'invalid' } });
    await expect(propose.execute(proposal(1.5))).rejects.toMatchObject({
      details: { amount: 'invalid' },
    });
    await expect(propose.execute({ ...proposal(), expulsionId: 'otra' })).rejects.toMatchObject({
      code: 'DEBT_NOT_FOUND',
    });

    const settled = setup(debtWith({ settledAt: new Date('2027-06-01T00:00:00Z') }));
    await expect(settled.propose.execute(proposal())).rejects.toMatchObject({
      code: 'DEBT_ALREADY_SETTLED',
    });
    const closed = setup(debtWith({ writtenOffAt: new Date('2027-06-02T00:00:00Z') }));
    await expect(closed.propose.execute(proposal())).rejects.toMatchObject({
      code: 'DEBT_ALREADY_WRITTEN_OFF',
    });
  });
});

describe('DecideDebtWriteOffUseCase', () => {
  afterEach(() => jest.restoreAllMocks());

  it('al aprobar registra la quita con su motivo y su aprobador', async () => {
    const { propose, decide, writeOffs } = setup();
    const pending = await propose.execute(proposal(400_000));
    const decided = await decide.execute({
      id: pending.id,
      decision: 'approved',
      reason: null,
      staff: LUIS,
    });
    expect(decided).toMatchObject({ status: 'approved', decidedBy: LUIS });
    expect(writeOffs.rows).toEqual([
      expect.objectContaining({
        expulsionId: EXPULSION,
        approvalId: pending.id,
        amount: pen(400_000),
        reasonCode: 'unlocatable',
        approvedBy: 'luis@ayni.pe',
      }),
    ]);
  });

  it('una quita que cubre el saldo cierra la deuda y queda en la auditoría', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { propose, decide, writeOffs } = setup();
    writeOffs.closesAt = 1_209_000;
    const pending = await propose.execute(proposal(1_209_000));
    await decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'delinquency.debt_written_off',
        expulsionId: EXPULSION,
        amount: 1_209_000,
        closedDebt: true,
      }),
    );
  });

  it('reintentar la misma aprobación no crea una segunda quita', async () => {
    const { propose, decide, writeOffs } = setup();
    const pending = await propose.execute(proposal(400_000));
    await decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS });
    await expect(
      decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING', details: { status: 'approved' } });
    expect(writeOffs.rows).toHaveLength(1);
  });

  it('quien propuso no puede aprobar ni rechazar', async () => {
    const { propose, decide, writeOffs } = setup();
    const pending = await propose.execute(proposal(400_000));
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
    expect(writeOffs.rows).toEqual([]);
  });

  it('al rechazar guarda el motivo y no quita nada', async () => {
    const { propose, decide, writeOffs } = setup();
    const pending = await propose.execute(proposal(400_000));
    const decided = await decide.execute({
      id: pending.id,
      decision: 'rejected',
      reason: 'Hay un teléfono nuevo verificado',
      staff: LUIS,
    });
    expect(decided).toMatchObject({
      status: 'rejected',
      decisionReason: 'Hay un teléfono nuevo verificado',
    });
    expect(writeOffs.rows).toEqual([]);
  });

  it('si el registro falla, la propuesta vuelve a pendiente', async () => {
    const { propose, decide, writeOffs, approvals } = setup();
    const pending = await propose.execute(proposal(400_000));
    writeOffs.failNext = true;
    await expect(
      decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toThrow('la base dijo que no');
    expect(approvals.reopened).toEqual([pending.id]);
    expect(approvals.rows.get(pending.id)!.status).toBe('pending');
  });

  it('si entre proponer y aprobar la deuda se cobró, la aprobación se niega', async () => {
    const { propose } = setup();
    const pending = await propose.execute(proposal(400_000));
    const settled = setup(debtWith({ settledAt: new Date('2027-06-21T00:00:00Z') }));
    settled.approvals.rows.set(pending.id, pending);
    await expect(
      settled.decide.execute({
        id: pending.id,
        decision: 'approved',
        reason: null,
        staff: LUIS,
      }),
    ).rejects.toMatchObject({ code: 'DEBT_ALREADY_SETTLED' });
    // No se auto-rechaza: sigue pendiente para que una persona decida qué hacer con ella.
    expect(settled.approvals.rows.get(pending.id)!.status).toBe('pending');
  });

  it('una propuesta vencida ya no se aprueba', async () => {
    const { propose } = setup();
    const pending = await propose.execute(proposal(400_000));
    const later = setup(debtWith(), { now: new Date('2027-06-24T15:00:00Z') });
    later.approvals.rows.set(pending.id, pending);
    await expect(
      later.decide.execute({ id: pending.id, decision: 'approved', reason: null, staff: LUIS }),
    ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING', details: { status: 'expired' } });
  });
});

describe('ListDebtWriteOffProposalsUseCase', () => {
  it('solo lista quitas y marca como vencida la que ya pasó su plazo', async () => {
    const { propose, list, approvals } = setup();
    const pending = await propose.execute(proposal(400_000));
    approvals.rows.set('ajeno', {
      ...pending,
      id: 'ajeno',
      action: 'guarantee_fund.movement',
    });
    const now = await list.execute({ limit: 10, cursor: null });
    expect(now.items.map((item) => item.id)).toEqual([pending.id]);

    const later = setup(debtWith(), { now: new Date('2027-06-24T15:00:00Z') });
    later.approvals.rows.set(pending.id, pending);
    const expired = await later.list.execute({ limit: 10, cursor: null });
    expect(expired.items[0]).toMatchObject({ status: 'expired' });
  });
});
