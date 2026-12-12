import {
  FakeWebAuthSession,
  InMemoryIdentityVerificationRepository,
} from '@/infrastructure/documents/IdentityVerificationAdapters';
import { createContainer } from '@/bootstrap/container';
import { parseEnv } from '@/bootstrap/env';

import { InMemoryAgreementRepository } from '@/infrastructure/agreements/InMemoryAgreementRepository';
import { InMemoryAuthApi } from '@/infrastructure/auth/InMemoryAuthApi';
import { FakeSocialSignIn } from '@/infrastructure/auth/ExpoSocialSignIn';
import { InMemorySocialAuthApi } from '@/infrastructure/auth/InMemorySocialAuthApi';
import { InMemoryPasscodeRepository } from '@/infrastructure/auth/InMemoryPasscodeRepository';
import { InMemoryCircleInvitationsRepository } from '@/infrastructure/circles/InMemoryCircleInvitationsRepository';
import { InMemoryCircleMembershipRepository } from '@/infrastructure/circles/InMemoryCircleMembershipRepository';
import { InMemoryCircleQuoteRepository } from '@/infrastructure/circles/InMemoryCircleQuoteRepository';
import { InMemoryJoinConfigRepository } from '@/infrastructure/circles/InMemoryJoinConfigRepository';
import { FakePaymentTokenizer } from '@/infrastructure/payments/FakePaymentTokenizer';
import { InMemoryCardRepository } from '@/infrastructure/payments/InMemoryCardRepository';
import { InMemoryPaymentRepository } from '@/infrastructure/payments/InMemoryPaymentRepository';
import {
  FakeFileUploader,
  FakeLocalFileCleaner,
  InMemoryDocumentRepository,
} from '@/infrastructure/documents/InMemoryDocumentRepository';

import { FakeFilePicker } from './FakeFilePicker';
import { InMemoryHomeContentRepository } from '@/infrastructure/home/HomeContentApiRepository';
import { InMemoryHelpRepository } from '@/infrastructure/help/InMemoryHelpRepository';
import { InMemoryNotificationRepository } from '@/infrastructure/notifications/InMemoryNotificationRepository';
import {
  FakePushNotifier,
  InMemoryPushRepository,
} from '@/infrastructure/notifications/InMemoryPushRepository';
import { InMemoryPayoutMethodRepository } from '@/infrastructure/payouts/InMemoryPayoutMethodRepository';
import { InMemoryUserProfileRepository } from '@/infrastructure/profile/InMemoryUserProfileRepository';
import { InMemoryReferralRepository } from '@/infrastructure/referrals/InMemoryReferralRepository';
import { InMemorySavingPlanRepository } from '@/infrastructure/savings/InMemorySavingPlanRepository';

import {
  FakeBiometricAuth,
  FakeClipboard,
  FakeFileShare,
  FakeDeviceLocale,
  FakeIdGenerator,
  FakeLayoutDirection,
  FakeShare,
  InMemoryBiometricPreference,
  InMemoryLanguagePreference,
  InMemoryLanguageSyncState,
  InMemoryPendingReferral,
  InMemoryTokenStorage,
} from './ports';

interface TestAdapters {
  tokenStorage: InMemoryTokenStorage;
  biometrics: FakeBiometricAuth;
  biometricPreference: InMemoryBiometricPreference;
  languagePreference: InMemoryLanguagePreference;
  languageSyncState: InMemoryLanguageSyncState;
  deviceLocale: FakeDeviceLocale;
  layoutDirection: FakeLayoutDirection;
  authApi: InMemoryAuthApi;
  socialAuthApi: InMemorySocialAuthApi;
  socialSignIn: FakeSocialSignIn;
  passcodes: InMemoryPasscodeRepository;
  joinConfig: InMemoryJoinConfigRepository;
  circleQuote: InMemoryCircleQuoteRepository;
  circleMembership: InMemoryCircleMembershipRepository;
  circleInvitations: InMemoryCircleInvitationsRepository;
  userProfile: InMemoryUserProfileRepository;
  payoutMethods: InMemoryPayoutMethodRepository;
  notifications: InMemoryNotificationRepository;
  push: InMemoryPushRepository;
  pushNotifier: FakePushNotifier;
  help: InMemoryHelpRepository;
  homeContent: InMemoryHomeContentRepository;
  payments: InMemoryPaymentRepository;
  cards: InMemoryCardRepository;
  paymentTokenizer: FakePaymentTokenizer;
  documents: InMemoryDocumentRepository;
  agreements: InMemoryAgreementRepository;
  filePicker: FakeFilePicker;
  fileUploader: FakeFileUploader;
  identityVerification: InMemoryIdentityVerificationRepository;
  webAuthSession: FakeWebAuthSession;
  fileCleaner: FakeLocalFileCleaner;
  referrals: InMemoryReferralRepository;
  sharer: FakeShare;
  clipboard: FakeClipboard;
  fileShare: FakeFileShare;
  pendingReferral: InMemoryPendingReferral;
  savings: InMemorySavingPlanRepository;
  ids: FakeIdGenerator;
}

/** Contenedor real con adaptadores en memoria: casos de uso reales, sin dispositivo ni red. */
export function createTestContainer(overrides: Partial<TestAdapters> = {}) {
  const adapters: TestAdapters = {
    tokenStorage: new InMemoryTokenStorage(),
    biometrics: new FakeBiometricAuth(),
    biometricPreference: new InMemoryBiometricPreference(),
    languagePreference: new InMemoryLanguagePreference(),
    languageSyncState: new InMemoryLanguageSyncState(),
    deviceLocale: new FakeDeviceLocale(),
    layoutDirection: new FakeLayoutDirection(),
    authApi: new InMemoryAuthApi({ latencyMs: 0 }),
    socialAuthApi: new InMemorySocialAuthApi(),
    socialSignIn: new FakeSocialSignIn(),
    passcodes: new InMemoryPasscodeRepository({ latencyMs: 0 }),
    joinConfig: new InMemoryJoinConfigRepository('PEN', { latencyMs: 0 }),
    circleQuote: new InMemoryCircleQuoteRepository({ latencyMs: 0 }),
    circleMembership: new InMemoryCircleMembershipRepository({ latencyMs: 0 }),
    circleInvitations: new InMemoryCircleInvitationsRepository({ latencyMs: 0, currency: 'PEN' }),
    userProfile: new InMemoryUserProfileRepository({ latencyMs: 0, currency: 'PEN' }),
    payoutMethods: new InMemoryPayoutMethodRepository('PEN', { latencyMs: 0 }),
    notifications: new InMemoryNotificationRepository('PEN', { latencyMs: 0, items: [] }),
    push: new InMemoryPushRepository(),
    pushNotifier: new FakePushNotifier(),
    help: new InMemoryHelpRepository(undefined, 0),
    homeContent: new InMemoryHomeContentRepository(),
    payments: new InMemoryPaymentRepository('PEN', { latencyMs: 0 }),
    cards: new InMemoryCardRepository({ latencyMs: 0 }),
    paymentTokenizer: new FakePaymentTokenizer({ latencyMs: 0 }),
    documents: new InMemoryDocumentRepository({ latencyMs: 0 }),
    agreements: new InMemoryAgreementRepository({ latencyMs: 0 }),
    filePicker: new FakeFilePicker(),
    fileUploader: new FakeFileUploader(),
    identityVerification: new InMemoryIdentityVerificationRepository(0),
    webAuthSession: new FakeWebAuthSession(),
    fileCleaner: new FakeLocalFileCleaner(),
    referrals: new InMemoryReferralRepository({ latencyMs: 0, currency: 'PEN' }),
    sharer: new FakeShare(),
    clipboard: new FakeClipboard(),
    fileShare: new FakeFileShare(),
    pendingReferral: new InMemoryPendingReferral(),
    savings: new InMemorySavingPlanRepository({
      latencyMs: 0,
      currency: 'PEN',
      now: () => new Date(2026, 9, 31),
    }),
    ids: new FakeIdGenerator(),
    ...overrides,
  };
  const env = parseEnv({ apiUrl: 'https://api.test.local/v1' });
  return { container: createContainer(env, adapters), adapters, env };
}
