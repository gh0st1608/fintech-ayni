import {
  ApproveKycUseCase,
  GetCircleUseCase,
  GetCurrentStaffUseCase,
  GetKycPageUrlUseCase,
  GetKycReviewUseCase,
  GetUserUseCase,
  AddSupportNoteUseCase,
  GetPayoutAccountsUseCase,
  ListApprovalsUseCase,
  GetHelpUseCase,
  GetHomeContentUseCase,
  SaveHomeContentUseCase,
  RemoveHomeContentUseCase,
  DecideDebtWriteOffUseCase,
  DecideExpulsionReversalUseCase,
  DecideRefundReleaseUseCase,
  DecideLateFeeWaiverUseCase,
  GetDebtDetailUseCase,
  ListDelinquencyUseCase,
  ListDebtWriteOffProposalsUseCase,
  ListExpulsionReversalProposalsUseCase,
  ListRefundReleaseProposalsUseCase,
  ListLateFeeWaiverProposalsUseCase,
  ProposeDebtWriteOffUseCase,
  ProposeExpulsionReversalUseCase,
  ProposeRefundReleaseUseCase,
  ProposeLateFeeWaiverUseCase,
  SaveHelpUseCase,
  ProposeFundMovementUseCase,
  DecideApprovalUseCase,
  RegisterPayoutAccountUseCase,
  DecideParameterChangeUseCase,
  ListBusinessParametersUseCase,
  ListParameterProposalsUseCase,
  ListParameterVersionsUseCase,
  PreviewParameterChangeUseCase,
  ProposeParameterChangeUseCase,
  ListCycleRunsUseCase,
  ListSupportNotesUseCase,
  RevealUserContactUseCase,
  RevokeUserSessionsUseCase,
  SetUserBlockedUseCase,
  GetGuaranteeFundUseCase,
  ListInstallmentsUseCase,
  ListPayoutsUseCase,
  ListCirclesUseCase,
  ListKycReviewsUseCase,
  RejectKycUseCase,
  SearchUsersUseCase,
  SetCirclePauseUseCase,
  SignInUseCase,
  SignOutUseCase,
  InitiateOidcFlowUseCase,
  HandleOidcCallbackUseCase,
} from '@/application/usecases';
import type {
  CirclesRepositoryPort,
  KycRepositoryPort,
  StaffAuthPort,
  UsersRepositoryPort,
  FinanceRepositoryPort,
  CycleRunsRepositoryPort,
  ParametersRepositoryPort,
  HelpRepositoryPort,
  HomeContentRepositoryPort,
} from '@/domain/ports';
import {
  CirclesApiRepository,
  DevStaffAuth,
  KycApiRepository,
  UsersApiRepository,
  FinanceApiRepository,
  CycleRunsApiRepository,
  ParametersApiRepository,
  HelpApiRepository,
  HomeContentApiRepository,
} from '@/infrastructure/api/adapters';
import { OidcStaffAuth } from '@/infrastructure/auth/OidcStaffAuth';
import { FetchHttpClient } from '@/infrastructure/http/FetchHttpClient';
import { TokenStore } from '@/infrastructure/http/TokenStore';

import type { AppConfig } from './env';

export interface AppContainer {
  auth: {
    signIn: SignInUseCase;
    current: GetCurrentStaffUseCase;
    signOut: SignOutUseCase;
    initiateFlow?: InitiateOidcFlowUseCase;
    handleCallback?: HandleOidcCallbackUseCase;
  };
  circles: {
    list: ListCirclesUseCase;
    get: GetCircleUseCase;
    setPause: SetCirclePauseUseCase;
  };
  kyc: {
    list: ListKycReviewsUseCase;
    get: GetKycReviewUseCase;
    pageUrl: GetKycPageUrlUseCase;
    approve: ApproveKycUseCase;
    reject: RejectKycUseCase;
  };
  users: {
    search: SearchUsersUseCase;
    get: GetUserUseCase;
    revokeSessions: RevokeUserSessionsUseCase;
    setBlocked: SetUserBlockedUseCase;
    revealContact: RevealUserContactUseCase;
    notes: ListSupportNotesUseCase;
    addNote: AddSupportNoteUseCase;
    payoutAccounts: GetPayoutAccountsUseCase;
    registerPayoutAccount: RegisterPayoutAccountUseCase;
  };
  cycleRuns: {
    list: ListCycleRunsUseCase;
  };
  /** Parámetros de negocio versionados (COPAYNI-134). */
  parameters: {
    list: ListBusinessParametersUseCase;
    preview: PreviewParameterChangeUseCase;
    propose: ProposeParameterChangeUseCase;
    proposals: ListParameterProposalsUseCase;
    decide: DecideParameterChangeUseCase;
    history: ListParameterVersionsUseCase;
  };
  help: {
    get: GetHelpUseCase;
    save: SaveHelpUseCase;
  };
  /** Ofertas y metas de Home (COPAYNI-25). */
  homeContent: {
    get: GetHomeContentUseCase;
    save: SaveHomeContentUseCase;
    remove: RemoveHomeContentUseCase;
  };
  finance: {
    installments: ListInstallmentsUseCase;
    payouts: ListPayoutsUseCase;
    guaranteeFund: GetGuaranteeFundUseCase;
    approvals: ListApprovalsUseCase;
    proposeMovement: ProposeFundMovementUseCase;
    decide: DecideApprovalUseCase;
    delinquency: ListDelinquencyUseCase;
    debt: GetDebtDetailUseCase;
    waiverProposals: ListLateFeeWaiverProposalsUseCase;
    proposeWaiver: ProposeLateFeeWaiverUseCase;
    decideWaiver: DecideLateFeeWaiverUseCase;
    writeOffProposals: ListDebtWriteOffProposalsUseCase;
    proposeWriteOff: ProposeDebtWriteOffUseCase;
    decideWriteOff: DecideDebtWriteOffUseCase;
    releaseProposals: ListRefundReleaseProposalsUseCase;
    proposeRelease: ProposeRefundReleaseUseCase;
    decideRelease: DecideRefundReleaseUseCase;
    reversalProposals: ListExpulsionReversalProposalsUseCase;
    proposeReversal: ProposeExpulsionReversalUseCase;
    decideReversal: DecideExpulsionReversalUseCase;
  };
}

export interface ContainerAdapters {
  auth: StaffAuthPort;
  circles: CirclesRepositoryPort;
  kyc: KycRepositoryPort;
  users: UsersRepositoryPort;
  finance: FinanceRepositoryPort;
  cycleRuns: CycleRunsRepositoryPort;
  parameters: ParametersRepositoryPort;
  help: HelpRepositoryPort;
  homeContent: HomeContentRepositoryPort;
}

/** Casos de uso sobre los adaptadores dados; las pruebas pasan dobles. */
export function createContainer(adapters: ContainerAdapters): AppContainer {
  return {
    auth: {
      signIn: new SignInUseCase(adapters.auth),
      current: new GetCurrentStaffUseCase(adapters.auth),
      signOut: new SignOutUseCase(adapters.auth),
      ...(adapters.auth.initiateFlow && {
        initiateFlow: new InitiateOidcFlowUseCase(adapters.auth),
      }),
      ...(adapters.auth.handleCallback && {
        handleCallback: new HandleOidcCallbackUseCase(adapters.auth),
      }),
    },
    circles: {
      list: new ListCirclesUseCase(adapters.circles),
      get: new GetCircleUseCase(adapters.circles),
      setPause: new SetCirclePauseUseCase(adapters.circles),
    },
    kyc: {
      list: new ListKycReviewsUseCase(adapters.kyc),
      get: new GetKycReviewUseCase(adapters.kyc),
      pageUrl: new GetKycPageUrlUseCase(adapters.kyc),
      approve: new ApproveKycUseCase(adapters.kyc),
      reject: new RejectKycUseCase(adapters.kyc),
    },
    users: {
      search: new SearchUsersUseCase(adapters.users),
      get: new GetUserUseCase(adapters.users),
      revokeSessions: new RevokeUserSessionsUseCase(adapters.users),
      setBlocked: new SetUserBlockedUseCase(adapters.users),
      revealContact: new RevealUserContactUseCase(adapters.users),
      notes: new ListSupportNotesUseCase(adapters.users),
      addNote: new AddSupportNoteUseCase(adapters.users),
      payoutAccounts: new GetPayoutAccountsUseCase(adapters.users),
      registerPayoutAccount: new RegisterPayoutAccountUseCase(adapters.users),
    },
    cycleRuns: {
      list: new ListCycleRunsUseCase(adapters.cycleRuns),
    },
    parameters: {
      list: new ListBusinessParametersUseCase(adapters.parameters),
      preview: new PreviewParameterChangeUseCase(adapters.parameters),
      propose: new ProposeParameterChangeUseCase(adapters.parameters),
      proposals: new ListParameterProposalsUseCase(adapters.parameters),
      decide: new DecideParameterChangeUseCase(adapters.parameters),
      history: new ListParameterVersionsUseCase(adapters.parameters),
    },
    help: {
      get: new GetHelpUseCase(adapters.help),
      save: new SaveHelpUseCase(adapters.help),
    },
    homeContent: {
      get: new GetHomeContentUseCase(adapters.homeContent),
      save: new SaveHomeContentUseCase(adapters.homeContent),
      remove: new RemoveHomeContentUseCase(adapters.homeContent),
    },
    finance: {
      installments: new ListInstallmentsUseCase(adapters.finance),
      payouts: new ListPayoutsUseCase(adapters.finance),
      guaranteeFund: new GetGuaranteeFundUseCase(adapters.finance),
      approvals: new ListApprovalsUseCase(adapters.finance),
      proposeMovement: new ProposeFundMovementUseCase(adapters.finance),
      decide: new DecideApprovalUseCase(adapters.finance),
      delinquency: new ListDelinquencyUseCase(adapters.finance),
      debt: new GetDebtDetailUseCase(adapters.finance),
      waiverProposals: new ListLateFeeWaiverProposalsUseCase(adapters.finance),
      proposeWaiver: new ProposeLateFeeWaiverUseCase(adapters.finance),
      decideWaiver: new DecideLateFeeWaiverUseCase(adapters.finance),
      writeOffProposals: new ListDebtWriteOffProposalsUseCase(adapters.finance),
      proposeWriteOff: new ProposeDebtWriteOffUseCase(adapters.finance),
      decideWriteOff: new DecideDebtWriteOffUseCase(adapters.finance),
      releaseProposals: new ListRefundReleaseProposalsUseCase(adapters.finance),
      proposeRelease: new ProposeRefundReleaseUseCase(adapters.finance),
      decideRelease: new DecideRefundReleaseUseCase(adapters.finance),
      reversalProposals: new ListExpulsionReversalProposalsUseCase(adapters.finance),
      proposeReversal: new ProposeExpulsionReversalUseCase(adapters.finance),
      decideReversal: new DecideExpulsionReversalUseCase(adapters.finance),
    },
  };
}

/** Único punto donde se eligen las implementaciones concretas (base técnica §7). */
export function createAppContainer(config: AppConfig): AppContainer {
  const tokens = new TokenStore();
  const http = new FetchHttpClient(config.apiUrl, tokens, config.httpTimeoutMs);
  const auth =
    config.authMode === 'oidc' && config.oidc
      ? new OidcStaffAuth(
          config.oidc.issuer,
          config.oidc.clientId,
          config.oidc.redirectUri,
          http,
          tokens,
        )
      : new DevStaffAuth(http, tokens);
  return createContainer({
    auth,
    circles: new CirclesApiRepository(http),
    kyc: new KycApiRepository(http),
    users: new UsersApiRepository(http),
    finance: new FinanceApiRepository(http),
    cycleRuns: new CycleRunsApiRepository(http),
    parameters: new ParametersApiRepository(http),
    help: new HelpApiRepository(http),
    homeContent: new HomeContentApiRepository(http),
  });
}
