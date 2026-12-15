import { Logger } from '@nestjs/common';

import {
  type RecordedRelease,
  type RefundRelease,
  type RefundReleasesPort,
} from '@src/modules/circles/application/ports/refund-releases.port';
import {
  type ApprovalsFilter,
  type StaffApprovalsPort,
} from '@src/modules/circles/application/ports/staff-approvals.port';
import {
  type DelinquencyQueryPort,
  type StoredDebt,
} from '@src/modules/circles/application/use-cases/admin-delinquency.use-cases';
import {
  DecideRefundReleaseUseCase,
  ListRefundReleaseProposalsUseCase,
  ProposeRefundReleaseUseCase,
} from '@src/modules/circles/application/use-cases/refund-releases.use-cases';
import { type ReleaseReason } from '@src/modules/circles/domain/services/refund-release';
import { type StaffActor, type StaffApproval } from '@src/modules/circles/domain/staff-approval';
import { type LedgerTransaction } from '@src/modules/circles/domain/value-objects/ledger-transaction';
import { Money } from '@src/shared/domain/value-objects/money';
import { TestClock } from '@test/support/create-test-app';
import { staffApprovalResolver } from '@test/support/join-circle.fixture';

const NOW = new Date('2027-06-20T15:00:00Z');
const ANA: StaffActor = { staffId: 'ana', email: 'ana@ayni.pe' };
const LUIS: StaffActor = { staffId: 'luis', email: 'luis@ayni.pe' };
const EXPULSION = '33333333-3333-4333-8333-333333333333';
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

class InMemoryReleases implements RefundReleasesPort {
  readonly rows: RefundRelease[] = [];
  readonly entries: LedgerTransaction[] = [];
  failNext = false;
  /** Como el `UPDATE` condicional: si ya se pagó, no hay nada que transferir. */
  alreadyPaid = false;

  record(
    release: {
      expulsionId: string;
      approvalId: string;
      amount: Money;
      reasonCode: ReleaseReason;
      note: string | null;
    },
    payment: (amount: Money) => LedgerTransaction | null,
  ): Promise<RecordedRelease> {
    if (this.failNext) return Promise.reject(new Error('la base dijo que no'));
    // Idempotente por aprobación, como el índice único de la tabla.
    const existing = this.rows.find((row) => row.approvalId === release.approvalId);
    if (existing) return Promise.resolve({ release: existing, toPay: null });
    const row: RefundRelease = {
      ...release,
      id: `r-${this.rows.length + 1}`,
      createdAt: NOW,
      approvedBy: 'luis@ayni.pe',
    };
    this.rows.push(row);
    if (this.alreadyPaid) return Promise.resolve({ release: row, toPay: null });
    const transaction = payment(release.amount);
    if (transaction) this.entries.push(transaction);
    this.alreadyPaid = true;
    return Promise.resolve({ release: row, toPay: release.amount });
  }

  listFor(expulsionId: string): Promise<RefundRelease[]> {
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
  // Expulsada antes de su turno: debe una cuota y tiene devolución, retenida al cerrar la junta.
  overdue: pen(300_000),
  lateFee: pen(9_000),
  settledAt: null,
  writtenOffAt: null,
  refundFrozenAt: new Date('2027-06-01T00:00:00Z'),
  refundedAt: null,
  cycleState: 'finished',
  revertedAt: null,
  installmentId: null,
  retentionApplied: pen(0),
  turnTaken: false,
  paid: pen(400_000),
  refund: pen(380_000),
  installments: null,
  retention: pen(0),
  startsOn: '2026-11-01',
  cadence: 'monthly',
  turns: 6,
  ...overrides,
});

function setup(debt: StoredDebt | null = debtWith(), options: { now?: Date } = {}) {
  const approvals = new InMemoryApprovals();
  const releases = new InMemoryReleases();
  const clock = new TestClock(options.now ?? NOW);
  const paid: { circleId: string; userId: string; amount: Money }[] = [];
  const query: DelinquencyQueryPort = {
    list: () => Promise.reject(new Error('no se usa')),
    debt: (id) => Promise.resolve(debt && id === debt.id ? debt : null),
  };
  return {
    approvals,
    releases,
    paid,
    clock,
    propose: new ProposeRefundReleaseUseCase(query, approvals, staffApprovalResolver(72), clock),
    list: new ListRefundReleaseProposalsUseCase(approvals, clock),
    decide: new DecideRefundReleaseUseCase(
      approvals,
      query,
      releases,
      {
        disburse: () => Promise.resolve(),
        refund: ({ circleId, userId, amount }) => {
          paid.push({ circleId, userId, amount });
          return Promise.resolve();
        },
      },
      clock,
    ),
  };
}

const proposeBy = (
  useCase: ProposeRefundReleaseUseCase,
  staff: StaffActor,
  reasonCode = 'debt_written_off',
) => useCase.execute({ expulsionId: EXPULSION, reasonCode, note: 'Cerrada por quita', staff });

describe('liberar una devolución retenida (COPAYNI-145)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('proponer', () => {
    it('deja la propuesta pendiente con el importe retenido y no paga nada', async () => {
      const { propose, releases, paid } = setup();

      const approval = await proposeBy(propose, ANA);

      expect(approval).toMatchObject({
        action: 'delinquency.refund_release',
        status: 'pending',
        proposedBy: ANA,
        payload: {
          expulsionId: EXPULSION,
          // El importe no se pide: es la devolución retenida, ya neta de la penalidad del 5 %.
          amount: 380_000,
          currency: 'PEN',
          reasonCode: 'debt_written_off',
          note: 'Cerrada por quita',
        },
      });
      expect(releases.rows).toEqual([]);
      expect(paid).toEqual([]);
    });

    it('exige un motivo del catálogo', async () => {
      const { propose } = setup();

      await expect(
        propose.execute({ expulsionId: EXPULSION, reasonCode: 'porque sí', staff: ANA }),
      ).rejects.toMatchObject({ details: { reasonCode: 'invalid' } });
    });

    it('con la junta en curso lo niega diciendo que la devolución aún no existe', async () => {
      // La devolución se calcula al cerrar, no al expulsar (pending-scope §3.1): antes de eso no
      // hay cifra que liberar, y decir solo «no se puede» obligaría a adivinar por qué.
      const { propose } = setup(debtWith({ cycleState: 'contributing', refundFrozenAt: null }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({
        code: 'CIRCLE_NOT_FINISHED',
        details: { cycleState: 'contributing' },
      });
    });

    it('a quien ya había cobrado su pozo no hay nada que liberarle', async () => {
      const { propose } = setup(debtWith({ paid: null, refund: null, refundFrozenAt: null }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({
        code: 'NO_REFUND_TO_RELEASE',
      });
    });

    it('una devolución que se pagó al cerrar sin deuda no está retenida', async () => {
      const { propose } = setup(debtWith({ refundFrozenAt: null }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({ code: 'REFUND_NOT_FROZEN' });
    });

    it('una devolución ya pagada no se vuelve a liberar', async () => {
      const { propose } = setup(debtWith({ refundedAt: new Date('2027-06-10T00:00:00Z') }));

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({ code: 'REFUND_ALREADY_PAID' });
    });

    it('una deuda que no existe es 404', async () => {
      const { propose } = setup(null);

      await expect(proposeBy(propose, ANA)).rejects.toMatchObject({ code: 'DEBT_NOT_FOUND' });
    });

    it('no admite dos propuestas a la vez sobre la misma devolución', async () => {
      const { propose } = setup();
      await proposeBy(propose, ANA);

      await expect(proposeBy(propose, LUIS)).rejects.toMatchObject({
        code: 'RELEASE_PROPOSAL_PENDING',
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
    it('al aprobarla sale el dinero y la deuda sigue viva', async () => {
      const { propose, decide, releases, paid } = setup();
      const approval = await proposeBy(propose, ANA);

      const decided = await decide.execute({
        id: approval.id,
        decision: 'approved',
        reason: null,
        staff: LUIS,
      });

      expect(decided.status).toBe('approved');
      expect(releases.rows).toMatchObject([
        { expulsionId: EXPULSION, approvalId: approval.id, reasonCode: 'debt_written_off' },
      ]);
      expect(releases.rows[0]!.amount).toEqual(pen(380_000));
      // El asiento saca el dinero de la cuenta por pagar de la persona hacia fuera.
      expect(releases.entries.map((entry) => entry.key)).toEqual(['refund_paid:c-1:u-1']);
      expect(releases.entries[0]!.netFor('refunds_payable')).toEqual(pen(-380_000));
      expect(releases.entries[0]!.netFor('external')).toEqual(pen(380_000));
      // Y la transferencia de verdad, una sola vez.
      expect(paid).toEqual([{ circleId: 'c-1', userId: 'u-1', amount: pen(380_000) }]);
    });

    it('reintentar la misma aprobación no paga dos veces', async () => {
      // Es el riesgo del ticket: esto desemboca en una transferencia real.
      const { propose, decide, approvals, releases, paid } = setup();
      const approval = await proposeBy(propose, ANA);
      await decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS });
      // Como si la aprobación se hubiese quedado a medias y alguien reintentara.
      await approvals.reopen(approval.id);

      await decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS });

      expect(releases.rows).toHaveLength(1);
      expect(releases.entries).toHaveLength(1);
      expect(paid).toHaveLength(1);
    });

    it('rechazarla deja la devolución retenida y el motivo registrado', async () => {
      const { propose, decide, releases, paid } = setup();
      const approval = await proposeBy(propose, ANA);

      const decided = await decide.execute({
        id: approval.id,
        decision: 'rejected',
        reason: 'Hay un acuerdo de pago en curso',
        staff: LUIS,
      });

      expect(decided).toMatchObject({
        status: 'rejected',
        decisionReason: 'Hay un acuerdo de pago en curso',
      });
      expect(releases.rows).toEqual([]);
      expect(paid).toEqual([]);
    });

    it('nadie aprueba su propia propuesta', async () => {
      const { propose, decide } = setup();
      const approval = await proposeBy(propose, ANA);

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: ANA }),
      ).rejects.toMatchObject({ code: 'APPROVAL_SELF_DECISION' });
    });

    it('si entre proponer y aprobar se cobró la deuda, la aprobación se niega', async () => {
      // El cobro libera la devolución solo (COPAYNI-170), así que ya no hay excepción que hacer.
      const debt = debtWith();
      const { propose, decide, paid } = setup(debt);
      const approval = await proposeBy(propose, ANA);
      debt.refundedAt = new Date('2027-06-21T00:00:00Z');

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toMatchObject({ code: 'REFUND_ALREADY_PAID' });
      expect(paid).toEqual([]);
    });

    it('si el registro falla, la propuesta vuelve a pendiente y no se transfiere nada', async () => {
      const { propose, decide, approvals, releases, paid } = setup();
      const approval = await proposeBy(propose, ANA);
      releases.failNext = true;

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toThrow('la base dijo que no');

      expect(approvals.reopened).toEqual([approval.id]);
      expect((await approvals.find(approval.id))?.status).toBe('pending');
      expect(paid).toEqual([]);
    });

    it('una propuesta vencida ya no se aprueba', async () => {
      const { propose, decide, clock, paid } = setup();
      const approval = await proposeBy(propose, ANA);
      clock.set(new Date(NOW.getTime() + 73 * 3_600_000));

      await expect(
        decide.execute({ id: approval.id, decision: 'approved', reason: null, staff: LUIS }),
      ).rejects.toMatchObject({ code: 'APPROVAL_NOT_PENDING' });
      expect(paid).toEqual([]);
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

      // Vencida se informa como tal aunque nadie la haya cerrado todavía.
      expect(page.items).toMatchObject([{ id: approval.id, status: 'expired' }]);
    });
  });
});
