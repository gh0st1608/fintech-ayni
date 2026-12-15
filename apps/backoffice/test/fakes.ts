import type {
  Cadence,
  CircleDetail,
  CirclesPage,
  CircleSummary,
  PauseAction,
  PauseResult,
} from '@/domain/circles/Circle';
import {
  type KycApproval,
  type KycPageUrl,
  type KycRejection,
  type KycReviewDetail,
  type KycReviewsPage,
  REJECTION_REASONS,
} from '@/domain/kyc/Kyc';
import type {
  CirclesFilter,
  CirclesRepositoryPort,
  DevCredentials,
  KycFilter,
  KycRepositoryPort,
  StaffAuthPort,
  UsersRepositoryPort,
  FinanceRepositoryPort,
  InstallmentsFilter,
  ApprovalsFilter,
  HelpRepositoryPort,
  HomeContentRepositoryPort,
  DelinquencyFilter,
  DebtWriteOffProposalsFilter,
  ExpulsionReversalProposalsFilter,
  RefundReleaseProposalsFilter,
  LateFeeWaiverProposalsFilter,
  CycleRunsRepositoryPort,
  ParametersRepositoryPort,
} from '@/domain/ports';
import type { Approval, ApprovalsPage, FundMovementProposal } from '@/domain/finance/Approval';
import type {
  PayoutAccount,
  PayoutAccountForm,
  PayoutAccounts,
} from '@/domain/payouts/PayoutAccount';
import type { HelpContent, HelpInput, HelpLanguage } from '@/domain/help/Help';
import type {
  ContentInput,
  ContentItem,
  ContentKind,
  HomeContent,
} from '@/domain/content/HomeContent';
import type {
  DebtDetail,
  DelinquencyPage,
  DebtWriteOffInput,
  DebtWriteOffProposal,
  DebtWriteOffProposalsPage,
  ExpulsionReversalInput,
  ExpulsionReversalProposal,
  ExpulsionReversalProposalsPage,
  RefundReleaseInput,
  RefundReleaseProposal,
  RefundReleaseProposalsPage,
  LateFeeWaiverInput,
  LateFeeWaiverProposal,
  LateFeeWaiverProposalsPage,
} from '@/domain/finance/Delinquency';
import { AppError } from '@/domain/shared/AppError';
import type {
  BusinessParameter,
  BusinessParameters,
  ChangeImpact,
  InvariantViolation,
  ParameterProposal,
  ParameterVersionEntry,
} from '@/domain/parameters/BusinessParameter';
import type { StaffMember } from '@/domain/staff/Staff';
import type {
  BlockResult,
  SupportNote,
  UserContact,
  UserDetail,
  UserSummary,
} from '@/domain/users/User';
import type { CycleRunsPage } from '@/domain/circles/CycleRun';
import type {
  GuaranteeFund,
  Installment,
  InstallmentsPage,
  InstallmentStatus,
  PayoutsPage,
} from '@/domain/finance/Finance';

export const NOW = new Date('2026-11-09T15:00:00Z');

export class InMemoryStaffAuth implements StaffAuthPort {
  staff: StaffMember | null = null;

  signIn(credentials: DevCredentials): Promise<StaffMember> {
    this.staff = {
      staffId: `dev:${credentials.email}`,
      email: credentials.email,
      roles: credentials.roles,
      authenticatedAt: NOW,
    };
    return Promise.resolve(this.staff);
  }

  current(): Promise<StaffMember | null> {
    return Promise.resolve(this.staff);
  }

  signOut(): void {
    this.staff = null;
  }
}

/**
 * Personal autenticado por SSO (COPAYNI-72). Al declarar `initiateFlow` y `handleCallback`, el
 * contenedor expone los casos de uso del flujo OIDC y la app se comporta como en producción.
 */
export class InMemoryOidcStaffAuth extends InMemoryStaffAuth {
  /** Destinos con los que se inició el flujo, en orden. */
  readonly flows: (string | undefined)[] = [];
  /** El código que el proveedor devuelve en la vuelta; con `null`, la vuelta falla. */
  code: string | null = 'code-1';

  initiateFlow(returnTo?: string): void {
    this.flows.push(returnTo);
  }

  handleCallback(code: string): Promise<StaffMember> {
    if (code !== this.code) {
      return Promise.reject(new AppError('unauthorized', 'Estado del flujo OIDC inválido'));
    }
    return this.signIn({ email: 'sso@ayni.pe', roles: ['operations'] });
  }
}

let sequence = 0;

export function circle(overrides: Partial<CircleDetail> = {}): CircleDetail {
  sequence += 1;
  const id = `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
  return {
    circleId: id,
    state: 'contributing',
    payout: { amount: 600_000, currency: 'PEN' },
    turns: 6,
    cadence: 'monthly',
    startsOn: '2026-12',
    startsOnDate: '2026-12-01',
    members: 4,
    createdAt: NOW,
    currentPeriod: '2026-12',
    pausedOn: null,
    memberships: [
      {
        userId: '11111111-1111-4111-8111-111111111111',
        position: 1,
        name: 'Juana P.',
        email: 'j***@mail.com',
        phone: '+51******321',
        joinedAt: NOW,
        expelledAt: null,
      },
    ],
    startProposal: null,
    ...overrides,
  };
}

export class InMemoryCircles implements CirclesRepositoryPort {
  readonly pauses: { circleId: string; action: PauseAction; reason: string }[] = [];
  pageSize = 25;

  constructor(public circles: CircleDetail[] = []) {}

  readonly requests: CirclesFilter[] = [];

  list(filter: CirclesFilter): Promise<CirclesPage> {
    this.requests.push(filter);
    const matching = this.circles.filter(
      (item) =>
        (!filter.state || item.state === filter.state) &&
        (!filter.cadence || item.cadence === filter.cadence),
    );
    const start = filter.cursor ? Number(filter.cursor) : 0;
    const items: CircleSummary[] = structuredClone(matching.slice(start, start + this.pageSize));
    const next = start + this.pageSize;
    return Promise.resolve({ items, nextCursor: next < matching.length ? String(next) : null });
  }

  get(circleId: string): Promise<CircleDetail> {
    const found = this.circles.find((item) => item.circleId === circleId);
    // Copias, como un backend real: el doble modifica sus juntas al pausar.
    return found
      ? Promise.resolve(structuredClone(found))
      : Promise.reject(new AppError('not_found', 'No existe', 'CIRCLE_NOT_FOUND'));
  }

  setPause(circleId: string, action: PauseAction, reason: string): Promise<PauseResult> {
    this.pauses.push({ circleId, action, reason });
    const found = this.circles.find((item) => item.circleId === circleId);
    if (found) found.state = action === 'pause' ? 'paused' : 'contributing';
    return Promise.resolve({ state: found?.state ?? 'paused', changed: true });
  }
}

export function kycReview(overrides: Partial<KycReviewDetail> = {}): KycReviewDetail {
  sequence += 1;
  return {
    id: `00000000-0000-4000-9000-${String(sequence).padStart(12, '0')}`,
    type: 'national_id',
    kind: 'national_id',
    status: 'in_review',
    pages: 2,
    monthlyIncome: null,
    submittedAt: NOW,
    superseded: false,
    subject: {
      userId: '22222222-2222-4222-8222-222222222222',
      name: 'Ana R.',
      email: 'a***@mail.com',
      phone: null,
    },
    reason: null,
    reviewedAt: null,
    reviewedBy: null,
    pageFiles: [
      { page: 1, purpose: 'national_id_front', sizeBytes: 1024 },
      { page: 2, purpose: 'national_id_back', sizeBytes: 1024 },
    ],
    ...overrides,
  };
}

/** Cola de KYC en memoria: resuelve como el backend, incluido el 409 si ya se resolvió. */
export class InMemoryKyc implements KycRepositoryPort {
  readonly approvals: { id: string; approval: KycApproval }[] = [];
  readonly rejections: { id: string; rejection: KycRejection }[] = [];
  readonly viewed: { id: string; page: number }[] = [];
  pageSize = 25;

  constructor(public reviews: KycReviewDetail[] = []) {}

  list(filter: KycFilter): Promise<KycReviewsPage> {
    const matching = this.reviews.filter(
      (review) => review.status === filter.status && (!filter.type || review.type === filter.type),
    );
    const start = filter.cursor ? Number(filter.cursor) : 0;
    const items = structuredClone(matching.slice(start, start + this.pageSize));
    const next = start + this.pageSize;
    return Promise.resolve({ items, nextCursor: next < matching.length ? String(next) : null });
  }

  get(id: string): Promise<KycReviewDetail> {
    const found = this.reviews.find((review) => review.id === id);
    return found
      ? Promise.resolve(structuredClone(found))
      : Promise.reject(new AppError('not_found', 'No existe', 'KYC_REVIEW_NOT_FOUND'));
  }

  pageUrl(id: string, page: number): Promise<KycPageUrl> {
    this.viewed.push({ id, page });
    return Promise.resolve({
      url: `https://s3.test/kyc/${id}/${String(page)}?X-Amz-Expires=60`,
      expiresAt: new Date(NOW.getTime() + 60_000),
    });
  }

  approve(id: string, approval: KycApproval): Promise<KycReviewDetail> {
    this.approvals.push({ id, approval });
    return this.decide(id, (review) => {
      review.status = 'approved';
      if (approval.monthlyIncome !== undefined && review.monthlyIncome) {
        review.monthlyIncome = { ...review.monthlyIncome, amount: approval.monthlyIncome };
      }
    });
  }

  reject(id: string, rejection: KycRejection): Promise<KycReviewDetail> {
    this.rejections.push({ id, rejection });
    return this.decide(id, (review) => {
      review.status = 'rejected';
      review.reason = REJECTION_REASONS[rejection.reason];
    });
  }

  private decide(id: string, change: (review: KycReviewDetail) => void): Promise<KycReviewDetail> {
    const found = this.reviews.find((review) => review.id === id);
    if (!found) return Promise.reject(new AppError('not_found', 'No existe'));
    if (found.status !== 'in_review') {
      return Promise.reject(
        new AppError('conflict', 'Este documento ya fue revisado', 'KYC_ALREADY_REVIEWED'),
      );
    }
    change(found);
    found.reviewedAt = NOW;
    found.reviewedBy = 'dev:ops@ayni.local';
    return Promise.resolve(structuredClone(found));
  }
}

export function person(overrides: Partial<UserDetail> = {}): UserDetail {
  sequence += 1;
  return {
    userId: `00000000-0000-4000-a000-${String(sequence).padStart(12, '0')}`,
    status: 'active',
    name: 'Rosa Q.',
    email: 'r***@mail.com',
    phone: '+51******321',
    preferredLanguage: 'es',
    createdAt: NOW,
    kyc: { national_id: 'approved', proof_of_income: 'in_review', additional: 'not_submitted' },
    circles: [],
    blocked: null,
    ...overrides,
  };
}

/**
 * Personas en memoria. `index` relaciona cada búsqueda exacta (email o teléfono completos, que el
 * doble sí conoce) con la persona; el id también se busca.
 */
export class InMemoryUsers implements UsersRepositoryPort {
  readonly searches: string[] = [];

  constructor(
    public people: UserDetail[] = [],
    private readonly index: Record<string, string> = {},
  ) {}

  search(query: string): Promise<UserSummary[]> {
    this.searches.push(query);
    const userId = this.index[query.toLowerCase()] ?? query;
    return Promise.resolve(
      this.people
        .filter((item) => item.userId === userId)
        .map((item) => ({
          userId: item.userId,
          status: item.status,
          name: item.name,
          email: item.email,
          phone: item.phone,
          preferredLanguage: item.preferredLanguage,
          createdAt: item.createdAt,
          blocked: item.blocked,
        })),
    );
  }

  get(userId: string): Promise<UserDetail> {
    const found = this.people.find((item) => item.userId === userId);
    return found
      ? Promise.resolve(structuredClone(found))
      : Promise.reject(new AppError('not_found', 'No existe', 'USER_NOT_FOUND'));
  }

  readonly actions: { userId: string; action: string; reason: string }[] = [];
  readonly noteBook: Record<string, SupportNote[]> = {};
  contact: UserContact = {
    email: 'rosa.quispe@mail.com',
    phone: '+51987654321',
    firstName: 'Rosa',
    lastName: 'Quispe',
  };

  revokeSessions(userId: string, reason: string): Promise<{ revokedSessions: number }> {
    this.actions.push({ userId, action: 'revoke', reason });
    return Promise.resolve({ revokedSessions: 2 });
  }

  setBlocked(userId: string, action: 'block' | 'unblock', reason: string): Promise<BlockResult> {
    this.actions.push({ userId, action, reason });
    const found = this.people.find((item) => item.userId === userId);
    const changed = action === 'block' ? found?.blocked === null : found?.blocked !== null;
    if (found) found.blocked = action === 'block' ? { at: NOW, reason } : null;
    return Promise.resolve({
      blocked: action === 'block',
      changed,
      revokedSessions: action === 'block' ? 1 : 0,
    });
  }

  revealContact(userId: string, reason: string): Promise<UserContact> {
    this.actions.push({ userId, action: 'reveal', reason });
    return Promise.resolve({ ...this.contact });
  }

  notes(userId: string): Promise<SupportNote[]> {
    return Promise.resolve(structuredClone(this.noteBook[userId] ?? []));
  }

  addNote(userId: string, body: string): Promise<SupportNote> {
    const note: SupportNote = {
      id: `00000000-0000-4000-d000-${String((this.noteBook[userId]?.length ?? 0) + 1).padStart(12, '0')}`,
      body,
      authorId: 'dev:soporte@ayni.local',
      authorEmail: 'soporte@ayni.local',
      createdAt: NOW,
    };
    this.noteBook[userId] = [note, ...(this.noteBook[userId] ?? [])];
    return Promise.resolve(structuredClone(note));
  }

  readonly accounts: Record<string, PayoutAccount[]> = {};
  readonly registrations: { userId: string; form: PayoutAccountForm; reason: string }[] = [];
  banks: Record<string, string> = { '002': 'BCP', '011': 'BBVA' };

  payoutAccounts(userId: string): Promise<PayoutAccounts> {
    const history = this.accounts[userId] ?? [];
    return Promise.resolve(
      structuredClone({
        current: history.find((account) => account.replacedAt === null) ?? null,
        history,
        banks: this.banks,
      }),
    );
  }

  registerPayoutAccount(
    userId: string,
    form: PayoutAccountForm,
    reason: string,
  ): Promise<PayoutAccount> {
    this.registrations.push({ userId, form, reason });
    const previous = this.accounts[userId] ?? [];
    for (const account of previous) account.replacedAt ??= NOW;
    const number = form.kind === 'bank_account' ? form.cci.slice(14, 18) : form.phone.slice(-4);
    const name =
      form.kind === 'bank_account'
        ? (this.banks[form.bankCode] ?? form.bankCode)
        : form.provider === 'yape'
          ? 'Yape'
          : 'Plin';
    const account: PayoutAccount = {
      id: `00000000-0000-4000-e000-${String(previous.length + 1).padStart(12, '0')}`,
      kind: form.kind,
      label: `${name} •••• ${number}`,
      bankCode: form.kind === 'bank_account' ? form.bankCode : null,
      bankName: form.kind === 'bank_account' ? name : null,
      accountType: form.kind === 'bank_account' ? form.accountType : null,
      walletProvider: form.kind === 'wallet' ? form.provider : null,
      last4: number,
      holderName: form.holderName,
      registeredAt: NOW,
      registeredBy: 'dev:ops@ayni.local',
      registeredByEmail: 'ops@ayni.local',
      replacedAt: null,
    };
    this.accounts[userId] = [account, ...previous];
    return Promise.resolve(structuredClone(account));
  }
}

/** Parámetros de negocio en memoria (COPAYNI-134). */
export class InMemoryParameters implements ParametersRepositoryPort {
  constructor(public result: BusinessParameters = { items: [], asOf: '2026-12-03' }) {}

  /** Cuántas veces se pidió el catálogo, para comprobar que no se pide por fila. */
  requests = 0;

  list(): Promise<BusinessParameters> {
    this.requests += 1;
    return Promise.resolve(structuredClone(this.result));
  }

  /** Lo que devuelve la vista previa; por defecto, un cambio publicable sin impacto. */
  previewResult: { impact: ChangeImpact; violations: InvariantViolation[] } = {
    impact: {
      group: 'entry_gate',
      reached: 0,
      outOf: 0,
      explanation: 'Nada en curso lo consulta.',
      removed: [],
      added: [],
    },
    violations: [],
  };

  readonly previewed: { parameterKey: string; value: string }[] = [];

  preview(
    parameterKey: string,
    value: string,
  ): Promise<{ impact: ChangeImpact; violations: InvariantViolation[] }> {
    this.previewed.push({ parameterKey, value });
    return Promise.resolve(structuredClone(this.previewResult));
  }

  readonly proposed: {
    parameterKey: string;
    value: string;
    effectiveFrom: string;
    reason: string;
  }[] = [];

  propose(
    parameterKey: string,
    input: { value: string; effectiveFrom: string; reason: string },
  ): Promise<ParameterProposal> {
    this.proposed.push({ parameterKey, ...input });
    const proposal = parameterProposal({ parameterKey, ...input });
    this.pending.push(proposal);
    return Promise.resolve(proposal);
  }

  pending: ParameterProposal[] = [];

  proposals(): Promise<{ items: ParameterProposal[]; nextCursor: string | null }> {
    return Promise.resolve({ items: structuredClone(this.pending), nextCursor: null });
  }

  readonly decided: { id: string; action: string; reason?: string }[] = [];

  decide(
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<ParameterProposal> {
    this.decided.push({
      id: proposalId,
      action: decision.action,
      ...(decision.action === 'reject' && { reason: decision.reason }),
    });
    const found = this.pending.find(({ id }) => id === proposalId) ?? parameterProposal();
    this.pending = this.pending.filter(({ id }) => id !== proposalId);
    return Promise.resolve({
      ...found,
      status: decision.action === 'approve' ? 'approved' : 'rejected',
    });
  }

  versions: ParameterVersionEntry[] = [];

  history(): Promise<ParameterVersionEntry[]> {
    return Promise.resolve(structuredClone(this.versions));
  }
}

/** Una propuesta pendiente con valores por defecto. */
export function parameterProposal(overrides: Partial<ParameterProposal> = {}): ParameterProposal {
  return {
    id: '00000000-0000-4000-d000-000000000001',
    parameterKey: 'RECOMMENDED_CIRCLES_LIMIT',
    value: '7',
    effectiveFrom: '2027-01-15',
    reason: 'Ajuste acordado con riesgo en el comité del lunes',
    status: 'pending',
    proposedBy: { staffId: 'dev:riesgo@ayni.local', email: 'riesgo@ayni.local' },
    proposedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 72 * 60 * 60 * 1000),
    decidedBy: null,
    decidedAt: null,
    decisionReason: null,
    ...overrides,
  };
}

/** Un parámetro con los valores por defecto de la pantalla. */
export function businessParameter(overrides: Partial<BusinessParameter> = {}): BusinessParameter {
  return {
    key: 'LATE_FEE_BPS',
    group: 'read_at_runtime',
    domain: 'risk',
    type: 'integer',
    unit: 'bps',
    editable: true,
    configurable: true,
    note: null,
    value: '300',
    source: 'environment',
    version: null,
    ...overrides,
  };
}

export class InMemoryCycleRuns implements CycleRunsRepositoryPort {
  constructor(public page: CycleRunsPage = { items: [], nextCursor: null }) {}

  list(): Promise<CycleRunsPage> {
    return Promise.resolve(structuredClone(this.page));
  }
}

export function installment(overrides: Partial<Installment> = {}): Installment {
  sequence += 1;
  return {
    id: `00000000-0000-4000-b000-${String(sequence).padStart(12, '0')}`,
    circleId: '00000000-0000-4000-8000-000000000042',
    position: 2,
    turn: 2,
    cadence: 'monthly',
    period: '2026-12',
    dueOn: '2026-12-01',
    amount: { amount: 100_000, currency: 'PEN' },
    status: 'overdue',
    paidAt: null,
    member: { userId: '11111111-1111-4111-8111-111111111111', name: 'Lucía M.' },
    ...overrides,
  };
}

/** Finanzas en memoria: filtra cuotas como el backend y guarda los filtros pedidos. */
export class InMemoryFinance implements FinanceRepositoryPort {
  readonly requests: InstallmentsFilter[] = [];
  pageSize = 25;

  constructor(
    public installmentItems: Installment[] = [],
    public payoutPage: PayoutsPage = { items: [], nextCursor: null },
    public fund: GuaranteeFund = { balances: [], totals: [], items: [], nextCursor: null },
  ) {}

  installments(filter: InstallmentsFilter): Promise<InstallmentsPage> {
    this.requests.push(filter);
    const matching = this.installmentItems.filter(
      (item) =>
        (!filter.status || item.status === filter.status) &&
        (!filter.period || item.period === filter.period) &&
        (!filter.cadence || item.cadence === filter.cadence),
    );
    const start = filter.cursor ? Number(filter.cursor) : 0;
    const next = start + this.pageSize;
    // Agrupa por estado y cadencia, como el backend (COPAYNI-118).
    const groups = [...new Set(matching.map((item) => `${item.status}|${item.cadence}`))];
    const totals = groups.map((group) => {
      const [status, cadence] = group.split('|') as [InstallmentStatus, Cadence];
      const ofGroup = matching.filter((item) => item.status === status && item.cadence === cadence);
      return {
        status,
        cadence,
        count: ofGroup.length,
        total: {
          amount: ofGroup.reduce((sum, item) => sum + item.amount.amount, 0),
          currency: 'PEN',
        },
      };
    });
    return Promise.resolve({
      totals,
      items: structuredClone(matching.slice(start, next)),
      nextCursor: next < matching.length ? String(next) : null,
    });
  }

  payouts(): Promise<PayoutsPage> {
    return Promise.resolve(structuredClone(this.payoutPage));
  }

  guaranteeFund(): Promise<GuaranteeFund> {
    return Promise.resolve(structuredClone(this.fund));
  }

  approvalItems: Approval[] = [];
  readonly proposals: FundMovementProposal[] = [];
  readonly decisions: { approvalId: string; action: string; reason?: string }[] = [];
  /** Quién propone en el fake; por defecto, otra persona del equipo. */
  proposer = { staffId: 'dev:ana@ayni.local', email: 'ana@ayni.local' };

  approvals(filter: ApprovalsFilter): Promise<ApprovalsPage> {
    return Promise.resolve(
      structuredClone({
        items: this.approvalItems.filter((item) => !filter.status || item.status === filter.status),
        nextCursor: null,
      }),
    );
  }

  proposeFundMovement(proposal: FundMovementProposal): Promise<Approval> {
    this.proposals.push(proposal);
    const approval: Approval = {
      id: `00000000-0000-4000-f000-${String(this.approvalItems.length + 1).padStart(12, '0')}`,
      movement: {
        kind: proposal.kind,
        amount: { amount: proposal.amount, currency: proposal.currency },
        reason: proposal.reason,
      },
      status: 'pending',
      proposedBy: this.proposer,
      proposedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 72 * 3_600_000),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    this.approvalItems = [approval, ...this.approvalItems];
    return Promise.resolve(structuredClone(approval));
  }

  private settle(approvalId: string, status: 'approved' | 'rejected', reason: string | null) {
    const found = this.approvalItems.find((item) => item.id === approvalId);
    if (!found) return Promise.reject(new AppError('not_found', 'No existe', 'APPROVAL_NOT_FOUND'));
    Object.assign(found, {
      status,
      decidedBy: { staffId: 'dev:luis@ayni.local', email: 'luis@ayni.local' },
      decidedAt: NOW,
      decisionReason: reason,
    });
    return Promise.resolve(structuredClone(found));
  }

  approve(approvalId: string): Promise<Approval> {
    this.decisions.push({ approvalId, action: 'approve' });
    return this.settle(approvalId, 'approved', null);
  }

  delinquencyPages: Partial<Record<string, DelinquencyPage>> = {};
  readonly delinquencyRequests: DelinquencyFilter[] = [];

  delinquency(filter: DelinquencyFilter): Promise<DelinquencyPage> {
    this.delinquencyRequests.push(filter);
    return Promise.resolve(
      structuredClone(
        this.delinquencyPages[filter.view] ?? {
          items: [],
          nextCursor: null,
          pending: [],
          writtenOff: [],
        },
      ),
    );
  }

  /** Desgloses por id de expulsión (COPAYNI-142); sin uno sembrado, la deuda no existe. */
  debts: Record<string, DebtDetail> = {};
  readonly debtRequests: string[] = [];

  debt(expulsionId: string): Promise<DebtDetail> {
    this.debtRequests.push(expulsionId);
    const detail = this.debts[expulsionId];
    return detail
      ? Promise.resolve(structuredClone(detail))
      : Promise.reject(new Error('DEBT_NOT_FOUND'));
  }

  reject(approvalId: string, reason: string): Promise<Approval> {
    this.decisions.push({ approvalId, action: 'reject', reason });
    return this.settle(approvalId, 'rejected', reason);
  }

  /** Condonaciones del cargo por mora (COPAYNI-143). */
  waiverItems: LateFeeWaiverProposal[] = [];
  readonly waiverInputs: LateFeeWaiverInput[] = [];
  readonly waiverDecisions: { proposalId: string; action: string; reason?: string }[] = [];

  waiverProposals(filter: LateFeeWaiverProposalsFilter): Promise<LateFeeWaiverProposalsPage> {
    return Promise.resolve(
      structuredClone({
        items: this.waiverItems.filter((item) => !filter.status || item.status === filter.status),
        nextCursor: null,
      }),
    );
  }

  proposeLateFeeWaiver(input: LateFeeWaiverInput): Promise<LateFeeWaiverProposal> {
    this.waiverInputs.push(input);
    const proposal: LateFeeWaiverProposal = {
      id: `00000000-0000-4000-e000-${String(this.waiverItems.length + 1).padStart(12, '0')}`,
      waiver: {
        expulsionId: input.expulsionId,
        amount: { amount: input.amount, currency: 'PEN' },
        reasonCode: input.reasonCode,
        note: input.note,
      },
      status: 'pending',
      proposedBy: this.proposer,
      proposedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 72 * 3_600_000),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    this.waiverItems = [proposal, ...this.waiverItems];
    return Promise.resolve(structuredClone(proposal));
  }

  private settleWaiver(id: string, status: 'approved' | 'rejected', reason: string | null) {
    const found = this.waiverItems.find((item) => item.id === id);
    if (!found) return Promise.reject(new AppError('not_found', 'No existe', 'APPROVAL_NOT_FOUND'));
    Object.assign(found, {
      status,
      decidedBy: { staffId: 'dev:luis@ayni.local', email: 'luis@ayni.local' },
      decidedAt: NOW,
      decisionReason: reason,
    });
    // Aprobar condona: la deuda sembrada baja, como la bajaría el backend.
    const detail = found.waiver && this.debts[found.waiver.expulsionId];
    if (status === 'approved' && found.waiver && detail) {
      const amount = found.waiver.amount;
      detail.waived = { amount: detail.waived.amount + amount.amount, currency: amount.currency };
      recomputeOutstanding(detail);
      detail.waivers = [
        {
          id: `w-${String(detail.waivers.length + 1)}`,
          approvalId: found.id,
          amount,
          reasonCode: found.waiver.reasonCode,
          note: found.waiver.note,
          createdAt: NOW,
          approvedBy: 'luis@ayni.local',
        },
        ...detail.waivers,
      ];
    }
    return Promise.resolve(structuredClone(found));
  }

  approveLateFeeWaiver(proposalId: string): Promise<LateFeeWaiverProposal> {
    this.waiverDecisions.push({ proposalId, action: 'approve' });
    return this.settleWaiver(proposalId, 'approved', null);
  }

  rejectLateFeeWaiver(proposalId: string, reason: string): Promise<LateFeeWaiverProposal> {
    this.waiverDecisions.push({ proposalId, action: 'reject', reason });
    return this.settleWaiver(proposalId, 'rejected', reason);
  }

  /** Quitas de deuda (COPAYNI-144). */
  writeOffItems: DebtWriteOffProposal[] = [];
  readonly writeOffInputs: DebtWriteOffInput[] = [];
  readonly writeOffDecisions: { proposalId: string; action: string; reason?: string }[] = [];

  writeOffProposals(filter: DebtWriteOffProposalsFilter): Promise<DebtWriteOffProposalsPage> {
    return Promise.resolve(
      structuredClone({
        items: this.writeOffItems.filter((item) => !filter.status || item.status === filter.status),
        nextCursor: null,
      }),
    );
  }

  proposeDebtWriteOff(input: DebtWriteOffInput): Promise<DebtWriteOffProposal> {
    this.writeOffInputs.push(input);
    const proposal: DebtWriteOffProposal = {
      id: `00000000-0000-4000-d000-${String(this.writeOffItems.length + 1).padStart(12, '0')}`,
      writeOff: {
        expulsionId: input.expulsionId,
        amount: { amount: input.amount, currency: 'PEN' },
        reasonCode: input.reasonCode,
        note: input.note,
      },
      status: 'pending',
      proposedBy: this.proposer,
      proposedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 72 * 3_600_000),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    this.writeOffItems = [proposal, ...this.writeOffItems];
    return Promise.resolve(structuredClone(proposal));
  }

  private settleWriteOff(id: string, status: 'approved' | 'rejected', reason: string | null) {
    const found = this.writeOffItems.find((item) => item.id === id);
    if (!found) return Promise.reject(new AppError('not_found', 'No existe', 'APPROVAL_NOT_FOUND'));
    Object.assign(found, {
      status,
      decidedBy: { staffId: 'dev:luis@ayni.local', email: 'luis@ayni.local' },
      decidedAt: NOW,
      decisionReason: reason,
    });
    // Aprobar quita: el saldo sembrado baja y, si llega a cero, la deuda queda cerrada por quita.
    const detail = found.writeOff && this.debts[found.writeOff.expulsionId];
    if (status === 'approved' && found.writeOff && detail) {
      const amount = found.writeOff.amount;
      detail.writtenOff = {
        amount: detail.writtenOff.amount + amount.amount,
        currency: amount.currency,
      };
      recomputeOutstanding(detail);
      detail.closedByWriteOff = detail.outstanding.amount === 0;
      detail.writeOffs = [
        {
          id: `o-${String(detail.writeOffs.length + 1)}`,
          approvalId: found.id,
          amount,
          reasonCode: found.writeOff.reasonCode,
          note: found.writeOff.note,
          createdAt: NOW,
          approvedBy: 'luis@ayni.local',
        },
        ...detail.writeOffs,
      ];
    }
    return Promise.resolve(structuredClone(found));
  }

  approveDebtWriteOff(proposalId: string): Promise<DebtWriteOffProposal> {
    this.writeOffDecisions.push({ proposalId, action: 'approve' });
    return this.settleWriteOff(proposalId, 'approved', null);
  }

  rejectDebtWriteOff(proposalId: string, reason: string): Promise<DebtWriteOffProposal> {
    this.writeOffDecisions.push({ proposalId, action: 'reject', reason });
    return this.settleWriteOff(proposalId, 'rejected', reason);
  }

  releaseItems: RefundReleaseProposal[] = [];
  readonly releaseInputs: RefundReleaseInput[] = [];
  readonly releaseDecisions: { proposalId: string; action: string; reason?: string }[] = [];

  refundReleaseProposals(
    filter: RefundReleaseProposalsFilter,
  ): Promise<RefundReleaseProposalsPage> {
    return Promise.resolve(
      structuredClone({
        items: this.releaseItems.filter((item) => !filter.status || item.status === filter.status),
        nextCursor: null,
      }),
    );
  }

  /** El importe no lo elige quien propone: es la devolución retenida de esa deuda. */
  proposeRefundRelease(input: RefundReleaseInput): Promise<RefundReleaseProposal> {
    this.releaseInputs.push(input);
    const frozen = this.debts[input.expulsionId]?.frozenRefund;
    if (!frozen) {
      return Promise.reject(
        new AppError('conflict', 'Esa devolución no está retenida', 'REFUND_NOT_FROZEN'),
      );
    }
    const proposal: RefundReleaseProposal = {
      id: `00000000-0000-4000-e000-${String(this.releaseItems.length + 1).padStart(12, '0')}`,
      release: {
        expulsionId: input.expulsionId,
        amount: frozen,
        reasonCode: input.reasonCode,
        note: input.note,
      },
      status: 'pending',
      proposedBy: this.proposer,
      proposedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 72 * 3_600_000),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    this.releaseItems = [proposal, ...this.releaseItems];
    return Promise.resolve(structuredClone(proposal));
  }

  private settleRelease(id: string, status: 'approved' | 'rejected', reason: string | null) {
    const found = this.releaseItems.find((item) => item.id === id);
    if (!found) return Promise.reject(new AppError('not_found', 'No existe', 'APPROVAL_NOT_FOUND'));
    Object.assign(found, {
      status,
      decidedBy: { staffId: 'dev:luis@ayni.local', email: 'luis@ayni.local' },
      decidedAt: NOW,
      decisionReason: reason,
    });
    // Aprobar paga: la devolución deja de estar retenida y **la deuda sigue igual**.
    const detail = found.release && this.debts[found.release.expulsionId];
    if (status === 'approved' && found.release && detail) {
      detail.frozenRefund = null;
      detail.refundReleases = [
        {
          id: `l-${String(detail.refundReleases.length + 1)}`,
          approvalId: found.id,
          amount: found.release.amount,
          reasonCode: found.release.reasonCode,
          note: found.release.note,
          createdAt: NOW,
          approvedBy: 'luis@ayni.local',
        },
        ...detail.refundReleases,
      ];
    }
    return Promise.resolve(structuredClone(found));
  }

  approveRefundRelease(proposalId: string): Promise<RefundReleaseProposal> {
    this.releaseDecisions.push({ proposalId, action: 'approve' });
    return this.settleRelease(proposalId, 'approved', null);
  }

  rejectRefundRelease(proposalId: string, reason: string): Promise<RefundReleaseProposal> {
    this.releaseDecisions.push({ proposalId, action: 'reject', reason });
    return this.settleRelease(proposalId, 'rejected', reason);
  }

  reversalItems: ExpulsionReversalProposal[] = [];
  readonly reversalInputs: ExpulsionReversalInput[] = [];
  readonly reversalDecisions: { proposalId: string; action: string; reason?: string }[] = [];

  expulsionReversalProposals(
    filter: ExpulsionReversalProposalsFilter,
  ): Promise<ExpulsionReversalProposalsPage> {
    return Promise.resolve(
      structuredClone({
        items: this.reversalItems.filter((item) => !filter.status || item.status === filter.status),
        nextCursor: null,
      }),
    );
  }

  /** Quien propone no elige qué se deshace: lo determina la expulsión. */
  proposeExpulsionReversal(input: ExpulsionReversalInput): Promise<ExpulsionReversalProposal> {
    this.reversalInputs.push(input);
    const debt = this.debts[input.expulsionId];
    if (!debt?.reversible.can) {
      return Promise.reject(
        new AppError('conflict', 'Esa expulsión no se puede revertir', 'TURN_ALREADY_TAKEN'),
      );
    }
    const proposal: ExpulsionReversalProposal = {
      id: `00000000-0000-4000-f000-${String(this.reversalItems.length + 1).padStart(12, '0')}`,
      reversal: {
        expulsionId: input.expulsionId,
        installmentId: '00000000-0000-4000-a000-000000000001',
        reasonCode: input.reasonCode,
        note: input.note,
      },
      status: 'pending',
      proposedBy: this.proposer,
      proposedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 72 * 3_600_000),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    this.reversalItems = [proposal, ...this.reversalItems];
    return Promise.resolve(structuredClone(proposal));
  }

  private settleReversal(id: string, status: 'approved' | 'rejected', reason: string | null) {
    const found = this.reversalItems.find((item) => item.id === id);
    if (!found) return Promise.reject(new AppError('not_found', 'No existe', 'APPROVAL_NOT_FOUND'));
    Object.assign(found, {
      status,
      decidedBy: { staffId: 'dev:luis@ayni.local', email: 'luis@ayni.local' },
      decidedAt: NOW,
      decisionReason: reason,
    });
    // Aprobar deshace: la deuda deja de existir y la expulsión queda marcada.
    const detail = found.reversal && this.debts[found.reversal.expulsionId];
    if (status === 'approved' && found.reversal && detail) {
      detail.revertedAt = NOW;
      detail.reversible = { can: false, blockedBy: 'already_reverted' };
      detail.expulsionReversals = [
        {
          id: `r-${String(detail.expulsionReversals.length + 1)}`,
          approvalId: found.id,
          installmentId: found.reversal.installmentId,
          reasonCode: found.reversal.reasonCode,
          note: found.reversal.note,
          retentionReturned: detail.breakdown?.retention ?? null,
          createdAt: NOW,
          approvedBy: 'luis@ayni.local',
        },
        ...detail.expulsionReversals,
      ];
    }
    return Promise.resolve(structuredClone(found));
  }

  approveExpulsionReversal(proposalId: string): Promise<ExpulsionReversalProposal> {
    this.reversalDecisions.push({ proposalId, action: 'approve' });
    return this.settleReversal(proposalId, 'approved', null);
  }

  rejectExpulsionReversal(proposalId: string, reason: string): Promise<ExpulsionReversalProposal> {
    this.reversalDecisions.push({ proposalId, action: 'reject', reason });
    return this.settleReversal(proposalId, 'rejected', reason);
  }
}

/** `total - waived - writtenOff`, como lo calcula el backend (COPAYNI-143 y COPAYNI-144). */
function recomputeOutstanding(detail: DebtDetail): void {
  detail.outstanding = {
    amount: detail.total.amount - detail.waived.amount - detail.writtenOff.amount,
    currency: detail.total.currency,
  };
}

export class InMemoryHelp implements HelpRepositoryPort {
  readonly saves: { language: HelpLanguage; input: HelpInput }[] = [];
  content: Record<HelpLanguage, HelpContent> = {
    es: {
      language: 'es',
      faqs: [
        {
          id: 'f-1',
          question: '¿Qué pasa si no pago a tiempo?',
          answer: 'Tienes 3 días de gracia.',
        },
      ],
      paymentPolicy: null,
      updatedAt: NOW,
      updatedBy: 'migration',
    },
    en: { language: 'en', faqs: [], paymentPolicy: null, updatedAt: null, updatedBy: null },
  };

  get(language: HelpLanguage): Promise<HelpContent> {
    return Promise.resolve(structuredClone(this.content[language]));
  }

  save(language: HelpLanguage, input: HelpInput): Promise<HelpContent> {
    this.saves.push({ language, input });
    this.content[language] = {
      language,
      faqs: input.faqs.map((faq, index) => ({ id: `s-${String(index + 1)}`, ...faq })),
      paymentPolicy: input.paymentPolicy,
      updatedAt: NOW,
      updatedBy: 'ops@ayni.local',
    };
    return this.get(language);
  }
}

/** Contenido de Home en memoria (COPAYNI-25). */
export class InMemoryHomeContent implements HomeContentRepositoryPort {
  readonly saves: { kind: ContentKind; id: string | null; input: ContentInput }[] = [];
  readonly removed: { kind: ContentKind; id: string }[] = [];
  content: HomeContent = {
    offers: [
      {
        id: 'o-1',
        texts: {
          es: { title: 'Nuevas ofertas', subtitle: 'Mira lo nuevo' },
          en: { title: '', subtitle: null },
        },
        illustration: 'megaphone',
        background: 'cream',
        target: 'referral',
        targetAmount: null,
        position: 0,
        active: true,
        startsOn: null,
        endsOn: null,
        updatedAt: NOW,
        updatedBy: 'ops@ayni.local',
      },
    ],
    goals: [
      {
        id: 'g-1',
        texts: {
          es: { title: 'Ahorro', subtitle: 'Gana cashback al ahorrar' },
          en: { title: 'Savings', subtitle: null },
        },
        illustration: 'piggy-bank',
        background: 'primary',
        target: 'savings_plans',
        targetAmount: null,
        position: 0,
        active: true,
        startsOn: null,
        endsOn: null,
        updatedAt: NOW,
        updatedBy: null,
      },
    ],
  };

  get(): Promise<HomeContent> {
    return Promise.resolve(structuredClone(this.content));
  }

  save(kind: ContentKind, id: string | null, input: ContentInput): Promise<ContentItem> {
    this.saves.push({ kind, id, input });
    const item: ContentItem = {
      id: id ?? `${kind}-nuevo`,
      texts: input.texts,
      illustration: input.illustration,
      background: input.background,
      target: input.target,
      targetAmount: input.targetAmount,
      position: input.position,
      active: input.active,
      startsOn: input.startsOn ? new Date(input.startsOn) : null,
      endsOn: input.endsOn ? new Date(input.endsOn) : null,
      updatedAt: NOW,
      updatedBy: 'ops@ayni.local',
    };
    const list = kind === 'offer' ? this.content.offers : this.content.goals;
    const index = list.findIndex((current) => current.id === item.id);
    if (index >= 0) list[index] = item;
    else list.push(item);
    return Promise.resolve(item);
  }

  remove(kind: ContentKind, id: string): Promise<void> {
    this.removed.push({ kind, id });
    if (kind === 'offer') this.content.offers = this.content.offers.filter((o) => o.id !== id);
    else this.content.goals = this.content.goals.filter((g) => g.id !== id);
    return Promise.resolve();
  }
}
