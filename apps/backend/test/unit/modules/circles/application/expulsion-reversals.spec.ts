import { Logger } from '@nestjs/common';

import {
  TurnAlreadyTakenError,
  type ExpulsionReversal,
  type ExpulsionReversalsPort,
  type RecordedReversal,
} from '@src/modules/circles/application/ports/expulsion-reversals.port';
import {
  type ApprovalsFilter,
  type StaffApprovalsPort,
} from '@src/modules/circles/application/ports/staff-approvals.port';
import {
  type DelinquencyQueryPort,
  type StoredDebt,
} from '@src/modules/circles/application/use-cases/admin-delinquency.use-cases';
import {
  DecideExpulsionReversalUseCase,
  ListExpulsionReversalProposalsUseCase,
  ProposeExpulsionReversalUseCase,
} from '@src/modules/circles/application/use-cases/expulsion-reversals.use-cases';
import { type ReversalReason } from '@src/modules/circles/domain/services/expulsion-reversal';
import { type StaffActor, type StaffApproval } from '@src/modules/circles/domain/staff-approval';
import { type LedgerTransaction } from '@src/modules/circles/domain/value-objects/ledger-transaction';
import { Money } from '@src/shared/domain/value-objects/money';
import { TestClock } from '@test/support/create-test-app';
import { staffApprovalResolver } from '@test/support/join-circle.fixture';

const NOW = new Date('2027-04-10T15:00:00Z');
const ANA: StaffActor = { staffId: 'ana', email: 'ana@ayni.pe' };
const LUIS: StaffActor = { staffId: 'luis', email: 'luis@ayni.pe' };
const EXPULSION = '44444444-4444-4444-8444-444444444444';
const INSTALLMENT = '55555555-5555-4555-8555-555555555555';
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

  /** Como el adaptador real: el plazo solo filtra cuando se pide un estado. */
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

class InMemoryReversals implements ExpulsionReversalsPort {
  readonly rows: ExpulsionReversal[] = [];
  readonly entries: LedgerTransaction[] = [];
  failNext = false;
  /** Como el único parcial de la posición: el turno se ocupó entre proponer y aplicar. */
  turnTaken: number | null = null;

  record(
    reversal: {
      expulsionId: string;
      approvalId: string;
      installmentId: string;
      reasonCode: ReversalReason;
      note: string | null;
    },
    retention: LedgerTransaction | null,
  ): Promise<RecordedReversal> {
    if (this.failNext) return Promise.reject(new Error('la base dijo que no'));
    if (this.turnTaken !== null) {
      return Promise.reject(new TurnAlreadyTakenError(this.turnTaken));
    }
    const existing = this.rows.find((row) => row.approvalId === reversal.approvalId);
    if (existing) return Promise.resolve({ reversal: existing, applied: false });
    const row: ExpulsionReversal = {
      ...reversal,
      id: `v-${String(this.rows.length + 1)}`,
      retentionReturned: retention?.netFor('retention_held') ?? null,
      createdAt: NOW,
      approvedBy: 'luis@ayni.pe',
    };
    this.rows.push(row);
    if (retention) this.entries.push(retention);
    return Promise.resolve({ reversal: row, applied: true });
  }

  listFor(expulsionId: string): Promise<ExpulsionReversal[]> {
    return Promise.resolve(this.rows.filter((row) => row.expulsionId === expulsionId).reverse());
  }
}

const debtWith = (overrides: Partial<StoredDebt> = {}): StoredDebt => ({
  id: EXPULSION,
  circleId: 'c-1',
  member: { userId: 'u-1', name: 'Marta S.' },
  period: '2027-03',
  expelledOn: '2027-03-06',
  position: 5,
  // Expulsada antes de su turno por una cuota que la pasarela nunca llegó a cobrar.
  overdue: pen(100_000),
  lateFee: pen(5_000),
  settledAt: null,
  writtenOffAt: null,
  refundFrozenAt: null,
  refundedAt: null,
  cycleState: 'contributing',
  revertedAt: null,
  installmentId: INSTALLMENT,
  retentionApplied: pen(0),
  turnTaken: false,
  paid: pen(200_000),
  refund: pen(190_000),
  installments: null,
  retention: pen(0),
  startsOn: '2026-11-01',
  cadence: 'monthly',
  turns: 6,
  ...overrides,
});

function setup(debt: StoredDebt | null = debtWith(), options: { now?: Date } = {}) {
  const approvals = new InMemoryApprovals();
  const reversals = new InMemoryReversals();
  const clock = new TestClock(options.now ?? NOW);
  const query: DelinquencyQueryPort = {
    list: () => Promise.reject(new Error('no se usa')),
    debt: (id) => Promise.resolve(debt && id === debt.id ? debt : null),
  };
  return {
    approvals,
    reversals,
    clock,
    propose: new ProposeExpulsionReversalUseCase(
      query,
      approvals,
      staffApprovalResolver(72),
      clock,
    ),
    list: new ListExpulsionReversalProposalsUseCase(approvals, clock),
    decide: new DecideExpulsionReversalUseCase(approvals, query, reversals, clock),
  };
}

const proposeBy = (
  useCase: ProposeExpulsionReversalUseCase,
  staff: StaffActor,
  reasonCode = 'gateway_outage',
) => useCase.execute({ expulsionId: EXPULSION, reasonCode, note: 'Caída del 01 al 03', staff });

describe('revertir una expulsión indebida (COPAYNI-146)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('proponer', () => {
    it('deja la propuesta pendiente con la cuota que se devolverá a cobrable', async () => {
      const { propose, reversals } = setup();

      const approval = await proposeBy(propose, ANA);

      expect(approval).toMatchObject({
        action: 'delinquency.expulsion_reversal',
        status: 'pending',
        proposedBy: ANA,
        payload: {
          expulsionId: EXPULSION,
          installmentId: INSTALLMENT,
          reasonCode: 'gateway_outage',
          note: 'Caída del 01 al 03',
        },
      });
      // Proponer no repone a nadie: el miembro sigue fuera hasta que otra persona apruebe.
      expect(reversals.rows).toEqual([]);
    });

    it('exige un motivo del catálogo', async () => {
      const { propose } = setup();

      await expect(
        propose.execute({ expulsionId: EXPULSION, reasonCode: 'me-da-pena', staff: ANA }),
      ).rejects.toMatchObject({ details: { reasonCode: 'invalid' } });
    });

    it('con el turno ya tomado lo niega diciendo de quién es ahora', async () => {
      // Es el límite real: el turno es de quien lo tomó (COPAYNI-59), y quitárselo para deshacer
      // un error de Ayni cambiaría una injusticia por otra.
      const { propose } = setup(debtWith({ turnTaken: true }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({
        code: 'TURN_ALREADY_TAKEN',
        details: { position: '5' },
      });
    });

    it('con la junta ya cerrada lo niega: los pozos ya se repartieron', async () => {
      const { propose } = setup(debtWith({ cycleState: 'finished' }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({
        code: 'CIRCLE_ALREADY_FINISHED',
      });
    });

    it('una deuda ya cobrada o ya quitada no se revierte, y dice cuál de las dos', async () => {
      const settled = setup(debtWith({ settledAt: NOW }));
      await expect(proposeBy(settled.propose, ANA)).rejects.toMatchObject({
        code: 'DEBT_ALREADY_CLOSED',
        details: { how: 'settled' },
      });

      const written = setup(debtWith({ writtenOffAt: NOW }));
      await expect(proposeBy(written.propose, ANA)).rejects.toMatchObject({
        code: 'DEBT_ALREADY_CLOSED',
        details: { how: 'written_off' },
      });
    });

    it('sin cuota impaga que devolver a cobrable, lo dice en vez de revertir a medias', async () => {
      const { propose } = setup(debtWith({ installmentId: null }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({
        code: 'NO_DEFAULTED_INSTALLMENT',
      });
    });

    it('una expulsión ya revertida no se revierte otra vez', async () => {
      const { propose } = setup(debtWith({ revertedAt: NOW }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({
        code: 'EXPULSION_ALREADY_REVERTED',
      });
    });

    it('una expulsión que no existe es 404', async () => {
      const { propose } = setup(null);

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({ code: 'DEBT_NOT_FOUND' });
    });

    it('no admite dos propuestas a la vez sobre la misma expulsión', async () => {
      const { propose } = setup();
      await proposeBy(propose, ANA);

      await expect(proposeBy(propose, LUIS)).rejects.toMatchObject({
        code: 'REVERSAL_PROPOSAL_PENDING',
      });
    });

    it('una propuesta vencida deja proponer otra', async () => {
      const { propose, clock } = setup();
      await proposeBy(propose, ANA);
      clock.set(new Date(NOW.getTime() + 73 * 3_600_000));

      await expect(proposeBy(propose, LUIS)).resolves.toMatchObject({ status: 'pending' });
    });
  });

  describe('decidir', () => {
    it('al aprobarla se registra la reversión con la cuota y el motivo', async () => {
      const { propose, decide, reversals } = setup();
      const approval = await proposeBy(propose, ANA);

      const decided = await decide.execute({
        id: approval.id,
        decision: 'approved',
        reason: null,
        staff: LUIS,
      });

      expect(decided.status).toBe('approved');
      expect(reversals.rows).toMatchObject([
        {
          expulsionId: EXPULSION,
          approvalId: approval.id,
          installmentId: INSTALLMENT,
          reasonCode: 'gateway_outage',
          // Quien no había cobrado su pozo no tuvo retención que devolver.
          retentionReturned: null,
        },
      ]);
      expect(reversals.entries).toEqual([]);
    });

    it('a quien ya había cobrado su pozo le devuelve la retención con su asiento', async () => {
      // La expulsión le pasó la retención al fondo (COPAYNI-60); si no debió ocurrir, ese dinero
      // tampoco debió moverse. El ledger no se edita: se añade el asiento que lo deshace.
      const { propose, decide, reversals } = setup(
        debtWith({ position: 2, paid: null, refund: null, retentionApplied: pen(60_000) }),
      );
      const approval = await proposeBy(propose, ANA);

      await decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS });

      expect(reversals.rows[0]!.retentionReturned).toEqual(pen(60_000));
      expect(reversals.entries.map((entry) => entry.key)).toEqual(['retention_returned:c-1:u-1']);
      expect(reversals.entries[0]!.netFor('guarantee_fund')).toEqual(pen(-60_000));
      expect(reversals.entries[0]!.netFor('retention_held')).toEqual(pen(60_000));
    });

    it('reintentar la misma aprobación no deshace nada dos veces', async () => {
      // Repetir devolvería la retención otra vez: dinero que sale del fondo sin causa.
      const { propose, decide, approvals, reversals } = setup(
        debtWith({ retentionApplied: pen(60_000) }),
      );
      const approval = await proposeBy(propose, ANA);
      await decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS });
      await approvals.reopen(approval.id);

      await decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS });

      expect(reversals.rows).toHaveLength(1);
      expect(reversals.entries).toHaveLength(1);
    });

    it('rechazarla deja al miembro fuera y el motivo registrado', async () => {
      const { propose, decide, reversals } = setup();
      const approval = await proposeBy(propose, ANA);

      const decided = await decide.execute({
        id: approval.id,
        decision: 'rejected',
        reason: 'El cobro sí se intentó tres veces',
        staff: LUIS,
      });

      expect(decided).toMatchObject({
        status: 'rejected',
        decisionReason: 'El cobro sí se intentó tres veces',
      });
      expect(reversals.rows).toEqual([]);
    });

    it('nadie aprueba su propia propuesta', async () => {
      const { propose, decide } = setup();
      const approval = await proposeBy(propose, ANA);

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: ANA }),
      ).rejects.toMatchObject({ code: 'APPROVAL_SELF_DECISION' });
    });

    it('si entre proponer y aprobar alguien toma el turno, la aprobación se niega', async () => {
      const debt = debtWith();
      const { propose, decide, reversals } = setup(debt);
      const approval = await proposeBy(propose, ANA);
      debt.turnTaken = true;

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toMatchObject({ code: 'TURN_ALREADY_TAKEN' });
      expect(reversals.rows).toEqual([]);
    });

    it('si el turno se ocupa en el instante de aplicar, lo dice y reabre la propuesta', async () => {
      // La lectura previa no basta: entre comprobar y escribir cabe que alguien lo tome, y lo que
      // lo impide de verdad es el único de la base.
      const { propose, decide, approvals, reversals } = setup();
      const approval = await proposeBy(propose, ANA);
      reversals.turnTaken = 5;

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toMatchObject({ code: 'TURN_ALREADY_TAKEN', details: { position: '5' } });
      expect(approvals.reopened).toEqual([approval.id]);
      expect((await approvals.find(approval.id))?.status).toBe('pending');
    });

    it('si el registro falla, la propuesta vuelve a pendiente', async () => {
      const { propose, decide, approvals, reversals } = setup();
      const approval = await proposeBy(propose, ANA);
      reversals.failNext = true;

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toThrow('la base dijo que no');

      expect(approvals.reopened).toEqual([approval.id]);
      expect((await approvals.find(approval.id))?.status).toBe('pending');
    });

    it('una propuesta vencida ya no se aprueba', async () => {
      const { propose, decide, clock, reversals } = setup();
      const approval = await proposeBy(propose, ANA);
      clock.set(new Date(NOW.getTime() + 73 * 3_600_000));

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING' });
      expect(reversals.rows).toEqual([]);
    });

    it('una propuesta que no existe es 404', async () => {
      const { decide } = setup();

      await expect(
        decide.execute({ id: 'no-existe', decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    });
  });

  describe('listar', () => {
    it('devuelve las propuestas con su estado efectivo', async () => {
      const { propose, list, clock } = setup();
      const approval = await proposeBy(propose, ANA);
      clock.set(new Date(NOW.getTime() + 73 * 3_600_000));

      const page = await list.execute({ limit: 10, cursor: null });

      expect(page.items).toMatchObject([{ id: approval.id, status: 'expired' }]);
    });
  });
});
