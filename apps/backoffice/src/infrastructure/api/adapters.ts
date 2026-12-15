import { z } from 'zod';

import type { CircleDetail, CirclesPage, PauseAction, PauseResult } from '@/domain/circles/Circle';
import type {
  BusinessParameters,
  ChangeImpact,
  InvariantViolation,
  ParameterProposal,
  ParameterVersionEntry,
  ProposalStatus,
} from '@/domain/parameters/BusinessParameter';
import type {
  KycApproval,
  KycPageUrl,
  KycRejection,
  KycReviewDetail,
  KycReviewsPage,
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
  PageFilter,
  CycleRunsRepositoryPort,
  ParametersRepositoryPort,
  ApprovalsFilter,
  HelpRepositoryPort,
  DelinquencyFilter,
  DebtWriteOffProposalsFilter,
  RefundReleaseProposalsFilter,
  ExpulsionReversalProposalsFilter,
  LateFeeWaiverProposalsFilter,
  HomeContentRepositoryPort,
} from '@/domain/ports';
import type {
  DebtDetail,
  DelinquencyPage,
  DebtWriteOffInput,
  DebtWriteOffProposal,
  DebtWriteOffProposalsPage,
  RefundReleaseInput,
  RefundReleaseProposal,
  RefundReleaseProposalsPage,
  ExpulsionReversalInput,
  ExpulsionReversalProposal,
  ExpulsionReversalProposalsPage,
  LateFeeWaiverInput,
  LateFeeWaiverProposal,
  LateFeeWaiverProposalsPage,
} from '@/domain/finance/Delinquency';
import type { HelpContent, HelpInput, HelpLanguage } from '@/domain/help/Help';
import type {
  ContentInput,
  ContentItem,
  ContentKind,
  HomeContent,
} from '@/domain/content/HomeContent';
import { AppError } from '@/domain/shared/AppError';
import type { StaffMember } from '@/domain/staff/Staff';
import type {
  BlockResult,
  SupportNote,
  UserContact,
  UserDetail,
  UserSummary,
} from '@/domain/users/User';
import type { CycleRunsPage } from '@/domain/circles/CycleRun';
import type { GuaranteeFund, InstallmentsPage, PayoutsPage } from '@/domain/finance/Finance';
import type { Approval, ApprovalsPage, FundMovementProposal } from '@/domain/finance/Approval';
import type {
  PayoutAccount,
  PayoutAccountForm,
  PayoutAccounts,
} from '@/domain/payouts/PayoutAccount';

import type { HttpClientPort } from '../http/FetchHttpClient';
import type { TokenStore } from '../http/TokenStore';
import {
  circleDetailSchema,
  circlesPageSchema,
  devSessionSchema,
  kycPageUrlSchema,
  kycReviewDetailSchema,
  kycReviewsPageSchema,
  pauseResultSchema,
  staffMeSchema,
  userDetailSchema,
  usersSearchSchema,
  blockResultSchema,
  businessParametersSchema,
  parameterProposalSchema,
  parameterProposalsSchema,
  parameterVersionsSchema,
  previewChangeSchema,
  cycleRunsPageSchema,
  revokeSessionsSchema,
  supportNoteSchema,
  supportNotesSchema,
  userContactSchema,
  guaranteeFundSchema,
  installmentsPageSchema,
  payoutsPageSchema,
  payoutAccountSchema,
  payoutAccountsSchema,
  approvalSchema,
  approvalsPageSchema,
  contentItemResponseSchema,
  helpContentSchema,
  homeContentSchema,
  debtDetailSchema,
  delinquencyPageSchema,
  debtWriteOffProposalSchema,
  debtWriteOffProposalsPageSchema,
  refundReleaseProposalSchema,
  refundReleaseProposalsPageSchema,
  expulsionReversalProposalSchema,
  expulsionReversalProposalsPageSchema,
  lateFeeWaiverProposalSchema,
  lateFeeWaiverProposalsPageSchema,
} from './schemas';

/**
 * Sesión con la identidad de desarrollo del backend (`POST /admin/v1/dev/sessions`): elige el
 * email y los roles. Solo existe con `STAFF_AUTH_PROVIDER=dev`.
 */
export class DevStaffAuth implements StaffAuthPort {
  constructor(
    private readonly http: HttpClientPort,
    private readonly tokens: TokenStore,
  ) {}

  async signIn(credentials: DevCredentials): Promise<StaffMember> {
    const session = await this.http.post('/admin/v1/dev/sessions', {
      schema: devSessionSchema,
      body: credentials,
      anonymous: true,
    });
    this.tokens.set(session.accessToken);
    const staff = await this.current();
    if (!staff) throw new AppError('unauthorized', 'No pudimos iniciar la sesión');
    return staff;
  }

  async current(signal?: AbortSignal): Promise<StaffMember | null> {
    if (!this.tokens.get()) return null;
    try {
      return await this.http.get('/admin/v1/me', { schema: staffMeSchema, signal });
    } catch (error) {
      if (error instanceof AppError && error.kind === 'unauthorized') {
        this.tokens.clear();
        return null;
      }
      throw error;
    }
  }

  signOut(): void {
    this.tokens.clear();
  }
}

export class CirclesApiRepository implements CirclesRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  list(filter: CirclesFilter, signal?: AbortSignal): Promise<CirclesPage> {
    const query = new URLSearchParams();
    if (filter.state) query.set('state', filter.state);
    if (filter.cadence) query.set('cadence', filter.cadence);
    if (filter.cursor) query.set('cursor', filter.cursor);
    if (filter.limit) query.set('limit', String(filter.limit));
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    return this.http.get(`/admin/v1/circles${suffix}`, { schema: circlesPageSchema, signal });
  }

  get(circleId: string, signal?: AbortSignal): Promise<CircleDetail> {
    return this.http.get(`/admin/v1/circles/${encodeURIComponent(circleId)}`, {
      schema: circleDetailSchema,
      signal,
    });
  }

  setPause(circleId: string, action: PauseAction, reason: string): Promise<PauseResult> {
    return this.http.post(`/admin/v1/circles/${encodeURIComponent(circleId)}/${action}`, {
      schema: pauseResultSchema,
      body: { reason },
    });
  }
}

/** Revisión manual del KYC (docs/api/admin.md, "Revisión manual del KYC"). */
export class KycApiRepository implements KycRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  list(filter: KycFilter, signal?: AbortSignal): Promise<KycReviewsPage> {
    const query = new URLSearchParams({ status: filter.status });
    if (filter.type) query.set('type', filter.type);
    if (filter.cursor) query.set('cursor', filter.cursor);
    if (filter.limit) query.set('limit', String(filter.limit));
    return this.http.get(`/admin/v1/kyc/reviews?${query.toString()}`, {
      schema: kycReviewsPageSchema,
      signal,
    });
  }

  get(id: string, signal?: AbortSignal): Promise<KycReviewDetail> {
    return this.http.get(`/admin/v1/kyc/reviews/${encodeURIComponent(id)}`, {
      schema: kycReviewDetailSchema,
      signal,
    });
  }

  pageUrl(id: string, page: number): Promise<KycPageUrl> {
    return this.http.get(
      `/admin/v1/kyc/reviews/${encodeURIComponent(id)}/pages/${String(page)}/url`,
      { schema: kycPageUrlSchema },
    );
  }

  approve(id: string, approval: KycApproval): Promise<KycReviewDetail> {
    return this.http.post(`/admin/v1/kyc/reviews/${encodeURIComponent(id)}/approve`, {
      schema: kycReviewDetailSchema,
      body: approval,
    });
  }

  reject(id: string, rejection: KycRejection): Promise<KycReviewDetail> {
    return this.http.post(`/admin/v1/kyc/reviews/${encodeURIComponent(id)}/reject`, {
      schema: kycReviewDetailSchema,
      body: rejection,
    });
  }
}

export class UsersApiRepository implements UsersRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  async search(query: string, signal?: AbortSignal): Promise<UserSummary[]> {
    const params = new URLSearchParams({ query });
    const page = await this.http.get(`/admin/v1/users?${params.toString()}`, {
      schema: usersSearchSchema,
      signal,
    });
    return page.items;
  }

  get(userId: string, signal?: AbortSignal): Promise<UserDetail> {
    return this.http.get(`/admin/v1/users/${encodeURIComponent(userId)}`, {
      schema: userDetailSchema,
      signal,
    });
  }

  revokeSessions(userId: string, reason: string): Promise<{ revokedSessions: number }> {
    return this.http.post(`/admin/v1/users/${encodeURIComponent(userId)}/sessions/revoke`, {
      schema: revokeSessionsSchema,
      body: { reason },
    });
  }

  setBlocked(userId: string, action: 'block' | 'unblock', reason: string): Promise<BlockResult> {
    return this.http.post(`/admin/v1/users/${encodeURIComponent(userId)}/${action}`, {
      schema: blockResultSchema,
      body: { reason },
    });
  }

  revealContact(userId: string, reason: string): Promise<UserContact> {
    return this.http.post(`/admin/v1/users/${encodeURIComponent(userId)}/pii/reveal`, {
      schema: userContactSchema,
      body: { reason },
    });
  }

  async notes(userId: string, signal?: AbortSignal): Promise<SupportNote[]> {
    const page = await this.http.get(`/admin/v1/users/${encodeURIComponent(userId)}/notes`, {
      schema: supportNotesSchema,
      signal,
    });
    return page.items;
  }

  addNote(userId: string, body: string): Promise<SupportNote> {
    return this.http.post(`/admin/v1/users/${encodeURIComponent(userId)}/notes`, {
      schema: supportNoteSchema,
      body: { body },
    });
  }

  payoutAccounts(userId: string, signal?: AbortSignal): Promise<PayoutAccounts> {
    return this.http.get(`/admin/v1/users/${encodeURIComponent(userId)}/payout-account`, {
      schema: payoutAccountsSchema,
      signal,
    });
  }

  registerPayoutAccount(
    userId: string,
    form: PayoutAccountForm,
    reason: string,
  ): Promise<PayoutAccount> {
    return this.http.put(`/admin/v1/users/${encodeURIComponent(userId)}/payout-account`, {
      schema: payoutAccountSchema,
      body: { ...form, reason },
    });
  }
}

function pageQuery(filter: PageFilter, extra: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(extra)) if (value) query.set(key, value);
  if (filter.cursor) query.set('cursor', filter.cursor);
  if (filter.limit) query.set('limit', String(filter.limit));
  return query.size > 0 ? `?${query.toString()}` : '';
}

export class FinanceApiRepository implements FinanceRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  installments(filter: InstallmentsFilter, signal?: AbortSignal): Promise<InstallmentsPage> {
    const query = pageQuery(filter, {
      status: filter.status,
      period: filter.period,
      cadence: filter.cadence,
    });
    return this.http.get(`/admin/v1/finance/installments${query}`, {
      schema: installmentsPageSchema,
      signal,
    });
  }

  payouts(filter: PageFilter, signal?: AbortSignal): Promise<PayoutsPage> {
    return this.http.get(`/admin/v1/finance/payouts${pageQuery(filter)}`, {
      schema: payoutsPageSchema,
      signal,
    });
  }

  guaranteeFund(filter: PageFilter, signal?: AbortSignal): Promise<GuaranteeFund> {
    return this.http.get(`/admin/v1/finance/guarantee-fund${pageQuery(filter)}`, {
      schema: guaranteeFundSchema,
      signal,
    });
  }

  approvals(filter: ApprovalsFilter, signal?: AbortSignal): Promise<ApprovalsPage> {
    return this.http.get(`/admin/v1/approvals${pageQuery(filter, { status: filter.status })}`, {
      schema: approvalsPageSchema,
      signal,
    });
  }

  proposeFundMovement(proposal: FundMovementProposal): Promise<Approval> {
    return this.http.post('/admin/v1/guarantee-fund/movements', {
      schema: approvalSchema,
      body: proposal,
    });
  }

  approve(approvalId: string): Promise<Approval> {
    return this.http.post(`/admin/v1/approvals/${encodeURIComponent(approvalId)}/approve`, {
      schema: approvalSchema,
      body: {},
    });
  }

  delinquency(filter: DelinquencyFilter, signal?: AbortSignal): Promise<DelinquencyPage> {
    return this.http.get(`/admin/v1/delinquency${pageQuery(filter, { view: filter.view })}`, {
      schema: delinquencyPageSchema,
      signal,
    });
  }

  debt(expulsionId: string, signal?: AbortSignal): Promise<DebtDetail> {
    return this.http.get(`/admin/v1/delinquency/debts/${encodeURIComponent(expulsionId)}`, {
      schema: debtDetailSchema,
      signal,
    });
  }

  waiverProposals(
    filter: LateFeeWaiverProposalsFilter,
    signal?: AbortSignal,
  ): Promise<LateFeeWaiverProposalsPage> {
    const query = pageQuery(filter, { status: filter.status });
    return this.http.get(`/admin/v1/delinquency/late-fee-waivers${query}`, {
      schema: lateFeeWaiverProposalsPageSchema,
      signal,
    });
  }

  proposeLateFeeWaiver({
    expulsionId,
    ...body
  }: LateFeeWaiverInput): Promise<LateFeeWaiverProposal> {
    const path = `/admin/v1/delinquency/debts/${encodeURIComponent(expulsionId)}/late-fee-waivers`;
    return this.http.post(path, { schema: lateFeeWaiverProposalSchema, body });
  }

  approveLateFeeWaiver(proposalId: string): Promise<LateFeeWaiverProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/late-fee-waivers/${id}/approve`, {
      schema: lateFeeWaiverProposalSchema,
      body: {},
    });
  }

  rejectLateFeeWaiver(proposalId: string, reason: string): Promise<LateFeeWaiverProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/late-fee-waivers/${id}/reject`, {
      schema: lateFeeWaiverProposalSchema,
      body: { reason },
    });
  }

  writeOffProposals(
    filter: DebtWriteOffProposalsFilter,
    signal?: AbortSignal,
  ): Promise<DebtWriteOffProposalsPage> {
    const query = pageQuery(filter, { status: filter.status });
    return this.http.get(`/admin/v1/delinquency/write-offs${query}`, {
      schema: debtWriteOffProposalsPageSchema,
      signal,
    });
  }

  proposeDebtWriteOff({ expulsionId, ...body }: DebtWriteOffInput): Promise<DebtWriteOffProposal> {
    const path = `/admin/v1/delinquency/debts/${encodeURIComponent(expulsionId)}/write-offs`;
    return this.http.post(path, { schema: debtWriteOffProposalSchema, body });
  }

  approveDebtWriteOff(proposalId: string): Promise<DebtWriteOffProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/write-offs/${id}/approve`, {
      schema: debtWriteOffProposalSchema,
      body: {},
    });
  }

  rejectDebtWriteOff(proposalId: string, reason: string): Promise<DebtWriteOffProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/write-offs/${id}/reject`, {
      schema: debtWriteOffProposalSchema,
      body: { reason },
    });
  }

  refundReleaseProposals(
    filter: RefundReleaseProposalsFilter,
    signal?: AbortSignal,
  ): Promise<RefundReleaseProposalsPage> {
    const query = pageQuery(filter, { status: filter.status });
    return this.http.get(`/admin/v1/delinquency/refund-releases${query}`, {
      schema: refundReleaseProposalsPageSchema,
      signal,
    });
  }

  /** Sin importe: se libera la devolución retenida entera (COPAYNI-145). */
  proposeRefundRelease({
    expulsionId,
    ...body
  }: RefundReleaseInput): Promise<RefundReleaseProposal> {
    const path = `/admin/v1/delinquency/debts/${encodeURIComponent(expulsionId)}/refund-release`;
    return this.http.post(path, { schema: refundReleaseProposalSchema, body });
  }

  approveRefundRelease(proposalId: string): Promise<RefundReleaseProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/refund-releases/${id}/approve`, {
      schema: refundReleaseProposalSchema,
      body: {},
    });
  }

  rejectRefundRelease(proposalId: string, reason: string): Promise<RefundReleaseProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/refund-releases/${id}/reject`, {
      schema: refundReleaseProposalSchema,
      body: { reason },
    });
  }

  expulsionReversalProposals(
    filter: ExpulsionReversalProposalsFilter,
    signal?: AbortSignal,
  ): Promise<ExpulsionReversalProposalsPage> {
    const query = pageQuery(filter, { status: filter.status });
    return this.http.get(`/admin/v1/delinquency/expulsion-reversals${query}`, {
      schema: expulsionReversalProposalsPageSchema,
      signal,
    });
  }

  /** Solo el motivo: lo que se deshace lo determina la expulsión (COPAYNI-146). */
  proposeExpulsionReversal({
    expulsionId,
    ...body
  }: ExpulsionReversalInput): Promise<ExpulsionReversalProposal> {
    const path = `/admin/v1/delinquency/expulsions/${encodeURIComponent(expulsionId)}/reversal`;
    return this.http.post(path, { schema: expulsionReversalProposalSchema, body });
  }

  approveExpulsionReversal(proposalId: string): Promise<ExpulsionReversalProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/expulsion-reversals/${id}/approve`, {
      schema: expulsionReversalProposalSchema,
      body: {},
    });
  }

  rejectExpulsionReversal(proposalId: string, reason: string): Promise<ExpulsionReversalProposal> {
    const id = encodeURIComponent(proposalId);
    return this.http.post(`/admin/v1/delinquency/expulsion-reversals/${id}/reject`, {
      schema: expulsionReversalProposalSchema,
      body: { reason },
    });
  }

  reject(approvalId: string, reason: string): Promise<Approval> {
    return this.http.post(`/admin/v1/approvals/${encodeURIComponent(approvalId)}/reject`, {
      schema: approvalSchema,
      body: { reason },
    });
  }
}

export class HelpApiRepository implements HelpRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  get(language: HelpLanguage, signal?: AbortSignal): Promise<HelpContent> {
    return this.http.get(`/admin/v1/help/${language}`, { schema: helpContentSchema, signal });
  }

  save(language: HelpLanguage, input: HelpInput): Promise<HelpContent> {
    return this.http.put(`/admin/v1/help/${language}`, {
      schema: helpContentSchema,
      body: input,
    });
  }
}

/** Contenido de Home (COPAYNI-25): se publica al instante en la app. */
export class HomeContentApiRepository implements HomeContentRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  get(signal?: AbortSignal): Promise<HomeContent> {
    return this.http.get('/admin/v1/home-content', { schema: homeContentSchema, signal });
  }

  save(kind: ContentKind, id: string | null, input: ContentInput): Promise<ContentItem> {
    const path = `/admin/v1/home-content/${kind === 'offer' ? 'offers' : 'goals'}`;
    const options = { schema: contentItemResponseSchema, body: input };
    return id ? this.http.put(`${path}/${id}`, options) : this.http.post(path, options);
  }

  async remove(kind: ContentKind, id: string): Promise<void> {
    await this.http.delete(
      `/admin/v1/home-content/${kind === 'offer' ? 'offers' : 'goals'}/${id}`,
      { schema: z.unknown() },
    );
  }
}

export class ParametersApiRepository implements ParametersRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  list(signal?: AbortSignal): Promise<BusinessParameters> {
    return this.http.get('/admin/v1/parameters', { schema: businessParametersSchema, signal });
  }

  preview(
    parameterKey: string,
    value: string,
    signal?: AbortSignal,
  ): Promise<{ impact: ChangeImpact; violations: InvariantViolation[] }> {
    return this.http.post(`/admin/v1/parameters/${encodeURIComponent(parameterKey)}/preview`, {
      schema: previewChangeSchema,
      body: { value },
      signal,
    });
  }

  async propose(
    parameterKey: string,
    input: { value: string; effectiveFrom: string; reason: string },
  ): Promise<ParameterProposal> {
    const created = await this.http.post(
      `/admin/v1/parameters/${encodeURIComponent(parameterKey)}/proposals`,
      {
        schema: z.object({ proposal: parameterProposalSchema, impact: z.unknown() }),
        body: input,
      },
    );
    return created.proposal;
  }

  proposals(
    filter: { status?: ProposalStatus },
    signal?: AbortSignal,
  ): Promise<{ items: ParameterProposal[]; nextCursor: string | null }> {
    const query = filter.status ? `?status=${filter.status}` : '';
    return this.http.get(`/admin/v1/parameter-proposals${query}`, {
      schema: parameterProposalsSchema,
      signal,
    });
  }

  decide(
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<ParameterProposal> {
    const path = `/admin/v1/parameter-proposals/${proposalId}/${decision.action}`;
    const body = decision.action === 'reject' ? { reason: decision.reason } : {};
    return this.http.post(path, { schema: parameterProposalSchema, body });
  }

  async history(parameterKey: string, signal?: AbortSignal): Promise<ParameterVersionEntry[]> {
    const page = await this.http.get(
      `/admin/v1/parameters/${encodeURIComponent(parameterKey)}/versions`,
      { schema: parameterVersionsSchema, signal },
    );
    return page.items;
  }
}

export class CycleRunsApiRepository implements CycleRunsRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  list(filter: PageFilter, signal?: AbortSignal): Promise<CycleRunsPage> {
    return this.http.get(`/admin/v1/cycle-runs${pageQuery(filter)}`, {
      schema: cycleRunsPageSchema,
      signal,
    });
  }
}
