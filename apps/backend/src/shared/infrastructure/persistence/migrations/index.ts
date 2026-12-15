import { CreateCircles1761652800000 } from './1761652800000-create-circles';
import { CreateAuth1761739200000 } from './1761739200000-create-auth';
import { CreatePayoutMethods1761825600000 } from './1761825600000-create-payout-methods';
import { AddJoinIdempotency1761912000000 } from './1761912000000-add-join-idempotency';
import { AddMembershipPrice1761998400000 } from './1761998400000-add-membership-price';
import { CreateCircleCycle1762084800000 } from './1762084800000-create-circle-cycle';
import { AddDelinquency1762171200000 } from './1762171200000-add-delinquency';
import { CreateGuaranteeFund1762257600000 } from './1762257600000-create-guarantee-fund';
import { AllowTurnReplacement1762344000000 } from './1762344000000-allow-turn-replacement';
import { AddPayoutRetention1762430400000 } from './1762430400000-add-payout-retention';
import { AddCirclePause1762516800000 } from './1762516800000-add-circle-pause';
import { AddPayinDeduction1762603200000 } from './1762603200000-add-payin-deduction';
import { CreateSavedCards1762689600000 } from './1762689600000-create-saved-cards';
import { AddPersonalInfo1762776000000 } from './1762776000000-add-personal-info';
import { CreateReferrals1762862400000 } from './1762862400000-create-referrals';
import { AddReferralDiscount1762948800000 } from './1762948800000-add-referral-discount';
import { CreateKycDocuments1763035200000 } from './1763035200000-create-kyc-documents';
import { CreateUserPasscodes1763121600000 } from './1763121600000-create-user-passcodes';
import { AddCircleStartApproval1763208000000 } from './1763208000000-add-circle-start-approval';
import { AddStartProposalRound1763294400000 } from './1763294400000-add-start-proposal-round';
import { CreateStaffAuditLog1763380800000 } from './1763380800000-create-staff-audit-log';
import { AddKycReview1763467200000 } from './1763467200000-add-kyc-review';
import { AddBackofficeSupport1763553600000 } from './1763553600000-add-backoffice-support';
import { AddMembershipTermsAcceptance1763640000000 } from './1763640000000-add-membership-terms-acceptance';
import { CreateIdentityVerifications1763726400000 } from './1763726400000-create-identity-verifications';
import { CreatePayoutAccounts1763812800000 } from './1763812800000-create-payout-accounts';
import { CreateStaffApprovals1763899200000 } from './1763899200000-create-staff-approvals';
import { CreateNotifications1763985600000 } from './1763985600000-create-notifications';
import { CreateHelpContent1764072000000 } from './1764072000000-create-help-content';
import { CreateInstallmentPaymentMethods1764158400000 } from './1764158400000-create-installment-payment-methods';
import { CreateSavingSubscriptions1764244800000 } from './1764244800000-create-saving-subscriptions';
import { AddContributionPaymentKey1764331200000 } from './1764331200000-add-contribution-payment-key';
import { PeruPayoutMethods1764417600000 } from './1764417600000-peru-payout-methods';
import { CreateMembershipAgreements1764504000000 } from './1764504000000-create-membership-agreements';
import { CreatePushDevices1764590400000 } from './1764590400000-create-push-devices';
import { CreateHomeContent1764676800000 } from './1764676800000-create-home-content';
import { CreateExternalIdentities1764763200000 } from './1764763200000-create-external-identities';
import { AddSocialFlowCodeVerifier1764849600000 } from './1764849600000-add-social-flow-code-verifier';
import { ExpandCircleTurns1764936000000 } from './1764936000000-expand-circle-turns';
import { ContractCircleMonths1765022400000 } from './1765022400000-contract-circle-months';
import { RequireMembershipPrice1765108800000 } from './1765108800000-require-membership-price';
import { FreezeCircleDelinquency1765195200000 } from './1765195200000-freeze-circle-delinquency';
import { ReissueMembershipAgreements1765281600000 } from './1765281600000-reissue-membership-agreements';
import { CreateBusinessParameters1765368000000 } from './1765368000000-create-business-parameters';
import { ApproveBusinessParameters1765454400000 } from './1765454400000-approve-business-parameters';
import { RecordCircleOriginator1765540800000 } from './1765540800000-record-circle-originator';
import { SeedOriginateGateParameters1765627200000 } from './1765627200000-seed-originate-gate-parameters';
import { SeedCircleMatchTolerance1765713600000 } from './1765713600000-seed-circle-match-tolerance';
import { CreateCircleQueue1765800000000 } from './1765800000000-create-circle-queue';
import { SeedOriginateBasketLimit1765886400000 } from './1765886400000-seed-originate-basket-limit';
import { AddCircleVisibility1765972800000 } from './1765972800000-add-circle-visibility';
import { SeedOriginatePrivateGateParameter1766059200000 } from './1766059200000-seed-originate-private-gate-parameter';
import { SeedPrivateTrustParameters1766145600000 } from './1766145600000-seed-private-trust-parameters';
import { CreateCircleInvitations1766232000000 } from './1766232000000-create-circle-invitations';
import { DeclineCircleInvitation1766318400000 } from './1766318400000-decline-circle-invitation';
import { SeedOriginateExpulsionGate1766404800000 } from './1766404800000-seed-originate-expulsion-gate';
import { SeedMinJoinWindow1766491200000 } from './1766491200000-seed-min-join-window';
import { CreateDelinquencyWaivers1766577600000 } from './1766577600000-create-delinquency-waivers';
import { CreateDebtWriteOffs1766836800000 } from './1766836800000-create-debt-writeoffs';
import { FreezeRefundWithOpenDebt1766923200000 } from './1766923200000-freeze-refund-with-open-debt';
import { CreateRefundReleases1767009600000 } from './1767009600000-create-refund-releases';
import { CreateExpulsionReversals1767096000000 } from './1767096000000-create-expulsion-reversals';
import { SeedOriginateOverflowFill1767182400000 } from './1767182400000-seed-originate-overflow-fill';

/** Migraciones en orden. Se listan explícitamente: el build no depende de globs. */
export const MIGRATIONS = [
  CreateCircles1761652800000,
  CreateAuth1761739200000,
  CreatePayoutMethods1761825600000,
  AddJoinIdempotency1761912000000,
  AddMembershipPrice1761998400000,
  CreateCircleCycle1762084800000,
  AddDelinquency1762171200000,
  CreateGuaranteeFund1762257600000,
  AllowTurnReplacement1762344000000,
  AddPayoutRetention1762430400000,
  AddCirclePause1762516800000,
  AddPayinDeduction1762603200000,
  CreateSavedCards1762689600000,
  AddPersonalInfo1762776000000,
  CreateReferrals1762862400000,
  AddReferralDiscount1762948800000,
  CreateKycDocuments1763035200000,
  CreateUserPasscodes1763121600000,
  AddCircleStartApproval1763208000000,
  AddStartProposalRound1763294400000,
  CreateStaffAuditLog1763380800000,
  AddKycReview1763467200000,
  AddBackofficeSupport1763553600000,
  AddMembershipTermsAcceptance1763640000000,
  CreateIdentityVerifications1763726400000,
  CreatePayoutAccounts1763812800000,
  CreateStaffApprovals1763899200000,
  CreateNotifications1763985600000,
  CreateHelpContent1764072000000,
  CreateInstallmentPaymentMethods1764158400000,
  CreateSavingSubscriptions1764244800000,
  AddContributionPaymentKey1764331200000,
  PeruPayoutMethods1764417600000,
  CreateMembershipAgreements1764504000000,
  CreatePushDevices1764590400000,
  CreateHomeContent1764676800000,
  CreateExternalIdentities1764763200000,
  AddSocialFlowCodeVerifier1764849600000,
  ExpandCircleTurns1764936000000,
  ContractCircleMonths1765022400000,
  RequireMembershipPrice1765108800000,
  FreezeCircleDelinquency1765195200000,
  ReissueMembershipAgreements1765281600000,
  CreateBusinessParameters1765368000000,
  ApproveBusinessParameters1765454400000,
  RecordCircleOriginator1765540800000,
  SeedOriginateGateParameters1765627200000,
  SeedCircleMatchTolerance1765713600000,
  CreateCircleQueue1765800000000,
  SeedOriginateBasketLimit1765886400000,
  AddCircleVisibility1765972800000,
  SeedOriginatePrivateGateParameter1766059200000,
  SeedPrivateTrustParameters1766145600000,
  CreateCircleInvitations1766232000000,
  DeclineCircleInvitation1766318400000,
  SeedOriginateExpulsionGate1766404800000,
  SeedMinJoinWindow1766491200000,
  CreateDelinquencyWaivers1766577600000,
  CreateDebtWriteOffs1766836800000,
  FreezeRefundWithOpenDebt1766923200000,
  CreateRefundReleases1767009600000,
  CreateExpulsionReversals1767096000000,
  SeedOriginateOverflowFill1767182400000,
];
