import { z } from 'zod';

import { CADENCES, CYCLE_STATES } from '@/domain/circles/Circle';
import { KYC_STATUSES, KYC_TYPES } from '@/domain/kyc/Kyc';
import { STAFF_ROLES } from '@/domain/staff/Staff';
import { KYC_DOCUMENT_STATES, USER_STATUSES } from '@/domain/users/User';
import { INSTALLMENT_STATUSES } from '@/domain/finance/Finance';
import { APPROVAL_STATUSES, FUND_MOVEMENT_KINDS } from '@/domain/finance/Approval';
import { HELP_LANGUAGES } from '@/domain/help/Help';
import {
  RELEASE_REASONS,
  REVERSAL_BLOCKERS,
  REVERSAL_REASONS,
  WAIVER_REASONS,
  WRITE_OFF_REASONS,
} from '@/domain/finance/Delinquency';
import {
  HISTORY_KINDS,
  HISTORY_STATES,
  PARAMETER_DOMAINS,
  PARAMETER_SOURCES,
  PARAMETER_TYPES,
  PROPOSAL_STATUSES,
  RETROACTIVITY_GROUPS,
} from '@/domain/parameters/BusinessParameter';
import { CONTENT_TARGETS, ILLUSTRATIONS } from '@/domain/content/HomeContent';
import {
  BANK_ACCOUNT_TYPES,
  PAYOUT_ACCOUNT_KINDS,
  WALLET_PROVIDERS,
} from '@/domain/payouts/PayoutAccount';

/** Contratos de docs/api/admin.md en fintech-ayni. Se validan en runtime: TypeScript no basta. */
const money = z.object({ amount: z.number().int(), currency: z.string().length(3) });
const isoDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const staffMeSchema = z.object({
  staffId: z.string().min(1),
  email: z.string().nullable(),
  // Un rol que esta versión no conoce se ignora en vez de romper la sesión.
  roles: z
    .array(z.string())
    .transform((roles) => STAFF_ROLES.filter((role) => roles.includes(role))),
  authenticatedAt: isoDate,
});

export const devSessionSchema = z.object({
  accessToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});

const summary = z.object({
  circleId: z.uuid(),
  state: z.enum(CYCLE_STATES),
  payout: money,
  // `turns`, `cadence` y el día real del arranque son el contrato de cadencias (COPAYNI-118).
  // El alias `months` que sigue enviando el backend no se lee.
  turns: z.number().int().positive(),
  cadence: z.enum(CADENCES),
  startsOn: z.string().regex(/^\d{4}-\d{2}$/),
  startsOnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  members: z.number().int().nonnegative(),
  createdAt: isoDate,
});

export const circlesPageSchema = z.object({
  items: z.array(summary),
  nextCursor: z.string().nullable(),
});

export const circleDetailSchema = summary.extend({
  currentPeriod: z.string().nullable(),
  pausedOn: z.string().nullable(),
  memberships: z.array(
    z.object({
      userId: z.uuid(),
      position: z.number().int().positive(),
      name: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      joinedAt: isoDate,
      expelledAt: isoDate.nullable(),
    }),
  ),
  startProposal: z
    .object({
      round: z.number().int().positive(),
      payout: money,
      months: z.number().int().positive(),
      respondBy: z.string(),
      accepted: z.number().int().nonnegative(),
      withdrawn: z.number().int().nonnegative(),
    })
    .nullable(),
});

export const pauseResultSchema = z.object({
  state: z.enum(CYCLE_STATES),
  changed: z.boolean(),
});

const kycSummary = z.object({
  id: z.uuid(),
  type: z.enum(KYC_TYPES),
  kind: z.string(),
  status: z.enum(KYC_STATUSES),
  pages: z.number().int().nonnegative(),
  monthlyIncome: money.nullable(),
  submittedAt: isoDate,
  superseded: z.boolean(),
  subject: z.object({
    userId: z.uuid(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }),
});

export const kycReviewsPageSchema = z.object({
  items: z.array(kycSummary),
  nextCursor: z.string().nullable(),
});

export const kycReviewDetailSchema = kycSummary.extend({
  reason: z.string().nullable(),
  reviewedAt: isoDate.nullable(),
  reviewedBy: z.string().nullable(),
  pageFiles: z.array(
    z.object({
      page: z.number().int().positive(),
      purpose: z.string(),
      sizeBytes: z.number().int().nonnegative(),
    }),
  ),
});

export const kycPageUrlSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  expiresAt: isoDate,
});

const userSummary = z.object({
  userId: z.uuid(),
  status: z.enum(USER_STATUSES),
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  preferredLanguage: z.string().nullable(),
  createdAt: isoDate,
  blocked: z.object({ at: isoDate, reason: z.string() }).nullable(),
});

export const usersSearchSchema = z.object({ items: z.array(userSummary) });

const kycState = z.enum(KYC_DOCUMENT_STATES);

export const userDetailSchema = userSummary.extend({
  kyc: z.object({ national_id: kycState, proof_of_income: kycState, additional: kycState }),
  circles: z.array(
    z.object({
      circleId: z.uuid(),
      state: z.enum(CYCLE_STATES),
      payout: money,
      months: z.number().int().positive(),
      position: z.number().int().positive(),
      joinedAt: isoDate,
      expelledAt: isoDate.nullable(),
    }),
  ),
});

const financeMember = z.object({ userId: z.uuid(), name: z.string().nullable() });
const period = z.string().regex(/^\d{4}-\d{2}$/);

export const installmentsPageSchema = z.object({
  totals: z.array(
    z.object({
      status: z.enum(INSTALLMENT_STATUSES),
      cadence: z.enum(CADENCES),
      count: z.number().int().nonnegative(),
      total: money,
    }),
  ),
  items: z.array(
    z.object({
      id: z.uuid(),
      circleId: z.uuid(),
      position: z.number().int().positive(),
      turn: z.number().int().positive(),
      cadence: z.enum(CADENCES),
      period,
      dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      amount: money,
      status: z.enum(INSTALLMENT_STATUSES),
      paidAt: isoDate.nullable(),
      member: financeMember,
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const payoutsPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      circleId: z.uuid(),
      position: z.number().int().positive(),
      turn: z.number().int().positive(),
      cadence: z.enum(CADENCES),
      period,
      amount: money,
      disbursedAt: isoDate,
      member: financeMember,
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const guaranteeFundSchema = z.object({
  balances: z.array(
    z.object({
      balance: money,
      activeCircles: z.number().int().nonnegative(),
      minimum: money,
      belowMinimum: z.boolean(),
    }),
  ),
  totals: z.array(
    z.object({
      cadence: z.enum(CADENCES).nullable(),
      contributed: money,
      used: money,
    }),
  ),
  items: z.array(
    z.object({
      transactionKey: z.string(),
      kind: z.string(),
      circleId: z.uuid().nullable(),
      cadence: z.enum(CADENCES).nullable(),
      period: period.nullable(),
      reason: z.string().nullable(),
      amount: money,
      createdAt: isoDate,
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const revokeSessionsSchema = z.object({ revokedSessions: z.number().int().nonnegative() });

export const blockResultSchema = z.object({
  blocked: z.boolean(),
  changed: z.boolean(),
  revokedSessions: z.number().int().nonnegative(),
});

export const userContactSchema = z.object({
  email: z.string().nullable(),
  phone: z.string().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
});

export const supportNoteSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  authorId: z.string(),
  authorEmail: z.string().nullable(),
  createdAt: isoDate,
});

export const supportNotesSchema = z.object({ items: z.array(supportNoteSchema) });

const staffRef = z.object({ staffId: z.string().min(1), email: z.string().nullable() });

export const approvalSchema = z.object({
  id: z.uuid(),
  movement: z.object({
    kind: z.enum(FUND_MOVEMENT_KINDS),
    amount: money,
    reason: z.string(),
  }),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: staffRef,
  proposedAt: isoDate,
  expiresAt: isoDate,
  decidedBy: staffRef.nullable(),
  decidedAt: isoDate.nullable(),
  decisionReason: z.string().nullable(),
});

export const approvalsPageSchema = z.object({
  items: z.array(approvalSchema),
  nextCursor: z.string().nullable(),
});

export const delinquencyPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      circleId: z.uuid(),
      member: z.object({ userId: z.uuid(), name: z.string().nullable() }),
      period: z.string().regex(/^\d{4}-\d{2}$/),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      amount: money,
      lateFee: money.nullable(),
      waived: money.nullable(),
      writtenOff: money.nullable(),
      writtenOffAt: isoDate.nullable(),
      refundFrozenAt: isoDate.nullable(),
      revertedAt: isoDate.nullable(),
      settledAt: isoDate.nullable(),
      graceEndsOn: z.string().nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
  pending: z.array(money),
  writtenOff: z.array(money),
});

const debtInstallmentSchema = z.object({
  turn: z.number().int().positive(),
  label: z.string(),
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: money,
  lateFee: money.nullable(),
});

const lateFeeWaiverSchema = z.object({
  id: z.uuid(),
  approvalId: z.uuid(),
  amount: money,
  reasonCode: z.enum(WAIVER_REASONS),
  note: z.string().nullable(),
  createdAt: isoDate,
  approvedBy: z.string().nullable(),
});

/** Una propuesta de condonación sobre el riel de doble aprobación (COPAYNI-143). */
export const lateFeeWaiverProposalSchema = z.object({
  id: z.uuid(),
  waiver: z
    .object({
      expulsionId: z.uuid(),
      amount: money,
      reasonCode: z.enum(WAIVER_REASONS),
      note: z.string().nullable(),
    })
    .nullable(),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: staffRef,
  proposedAt: isoDate,
  expiresAt: isoDate,
  decidedBy: staffRef.nullable(),
  decidedAt: isoDate.nullable(),
  decisionReason: z.string().nullable(),
});

export const lateFeeWaiverProposalsPageSchema = z.object({
  items: z.array(lateFeeWaiverProposalSchema),
  nextCursor: z.string().nullable(),
});

const debtWriteOffSchema = z.object({
  id: z.uuid(),
  approvalId: z.uuid(),
  amount: money,
  reasonCode: z.enum(WRITE_OFF_REASONS),
  note: z.string().nullable(),
  createdAt: isoDate,
  approvedBy: z.string().nullable(),
});

/** Una propuesta de quita sobre el mismo riel de doble aprobación (COPAYNI-144). */
export const debtWriteOffProposalSchema = z.object({
  id: z.uuid(),
  writeOff: z
    .object({
      expulsionId: z.uuid(),
      amount: money,
      reasonCode: z.enum(WRITE_OFF_REASONS),
      note: z.string().nullable(),
    })
    .nullable(),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: staffRef,
  proposedAt: isoDate,
  expiresAt: isoDate,
  decidedBy: staffRef.nullable(),
  decidedAt: isoDate.nullable(),
  decisionReason: z.string().nullable(),
});

export const debtWriteOffProposalsPageSchema = z.object({
  items: z.array(debtWriteOffProposalSchema),
  nextCursor: z.string().nullable(),
});

const refundReleaseSchema = z.object({
  id: z.uuid(),
  approvalId: z.uuid(),
  amount: money,
  reasonCode: z.enum(RELEASE_REASONS),
  note: z.string().nullable(),
  createdAt: isoDate,
  approvedBy: z.string().nullable(),
});

/** Una propuesta de liberación sobre el mismo riel de doble aprobación (COPAYNI-145). */
export const refundReleaseProposalSchema = z.object({
  id: z.uuid(),
  release: z
    .object({
      expulsionId: z.uuid(),
      amount: money,
      reasonCode: z.enum(RELEASE_REASONS),
      note: z.string().nullable(),
    })
    .nullable(),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: staffRef,
  proposedAt: isoDate,
  expiresAt: isoDate,
  decidedBy: staffRef.nullable(),
  decidedAt: isoDate.nullable(),
  decisionReason: z.string().nullable(),
});

export const refundReleaseProposalsPageSchema = z.object({
  items: z.array(refundReleaseProposalSchema),
  nextCursor: z.string().nullable(),
});

const expulsionReversalSchema = z.object({
  id: z.uuid(),
  approvalId: z.uuid(),
  installmentId: z.uuid(),
  reasonCode: z.enum(REVERSAL_REASONS),
  note: z.string().nullable(),
  retentionReturned: money.nullable(),
  createdAt: isoDate,
  approvedBy: z.string().nullable(),
});

/** Una propuesta de reversión sobre el mismo riel de doble aprobación (COPAYNI-146). */
export const expulsionReversalProposalSchema = z.object({
  id: z.uuid(),
  reversal: z
    .object({
      expulsionId: z.uuid(),
      installmentId: z.uuid(),
      reasonCode: z.enum(REVERSAL_REASONS),
      note: z.string().nullable(),
    })
    .nullable(),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: staffRef,
  proposedAt: isoDate,
  expiresAt: isoDate,
  decidedBy: staffRef.nullable(),
  decidedAt: isoDate.nullable(),
  decisionReason: z.string().nullable(),
});

export const expulsionReversalProposalsPageSchema = z.object({
  items: z.array(expulsionReversalProposalSchema),
  nextCursor: z.string().nullable(),
});

export const debtDetailSchema = z.object({
  id: z.uuid(),
  circleId: z.uuid(),
  member: z.object({ userId: z.uuid(), name: z.string().nullable() }),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  expelledOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  settledAt: isoDate.nullable(),
  total: money,
  lateFee: money,
  breakdown: z
    .object({
      overdue: z.array(debtInstallmentSchema),
      upcoming: z.array(debtInstallmentSchema),
      overdueSubtotal: money,
      upcomingSubtotal: money,
      principal: money,
      lateFee: money,
      retention: money,
      total: money,
    })
    .nullable(),
  waived: money,
  writtenOff: money,
  outstanding: money,
  waivers: z.array(lateFeeWaiverSchema),
  writeOffs: z.array(debtWriteOffSchema),
  closedByWriteOff: z.boolean(),
  paid: money.nullable(),
  refund: money.nullable(),
  frozenRefund: money.nullable(),
  refundReleases: z.array(refundReleaseSchema),
  revertedAt: isoDate.nullable(),
  reversible: z.object({
    can: z.boolean(),
    blockedBy: z.enum(REVERSAL_BLOCKERS).nullable(),
  }),
  expulsionReversals: z.array(expulsionReversalSchema),
});

export const helpContentSchema = z.object({
  language: z.enum(HELP_LANGUAGES),
  faqs: z.array(z.object({ id: z.string().min(1), question: z.string(), answer: z.string() })),
  paymentPolicy: z.string().nullable(),
  updatedAt: isoDate.nullable(),
  updatedBy: z.string().nullable(),
});

const contentTextSchema = z.object({ title: z.string(), subtitle: z.string().nullable() });

const contentItemSchema = z.object({
  id: z.uuid(),
  texts: z.object({ es: contentTextSchema, en: contentTextSchema }),
  illustration: z.enum(ILLUSTRATIONS),
  background: z.string().min(1),
  target: z.enum(CONTENT_TARGETS),
  targetAmount: z.number().int().nullable(),
  position: z.number().int(),
  active: z.boolean(),
  // Las metas no tienen vigencia: el campo no viene y se normaliza a null.
  startsOn: isoDate.nullish().transform((value) => value ?? null),
  endsOn: isoDate.nullish().transform((value) => value ?? null),
  updatedAt: isoDate,
  updatedBy: z.string().nullable(),
});

/** Contenido de Home del back-office (COPAYNI-25): incluye lo apagado y lo vencido. */
export const homeContentSchema = z.object({
  offers: z.array(contentItemSchema),
  goals: z.array(contentItemSchema),
});

export const contentItemResponseSchema = contentItemSchema;

export const payoutAccountSchema = z.object({
  id: z.uuid(),
  kind: z.enum(PAYOUT_ACCOUNT_KINDS),
  label: z.string().min(1),
  bankCode: z.string().nullable(),
  bankName: z.string().nullable(),
  accountType: z.enum(BANK_ACCOUNT_TYPES).nullable(),
  walletProvider: z.enum(WALLET_PROVIDERS).nullable(),
  last4: z.string().regex(/^\d{4}$/),
  holderName: z.string(),
  registeredAt: isoDate,
  registeredBy: z.string(),
  registeredByEmail: z.string().nullable(),
  replacedAt: isoDate.nullable(),
});

export const payoutAccountsSchema = z.object({
  current: payoutAccountSchema.nullable(),
  history: z.array(payoutAccountSchema),
  banks: z.record(z.string(), z.string()),
});

export const businessParametersSchema = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      group: z.enum(RETROACTIVITY_GROUPS),
      domain: z.enum(PARAMETER_DOMAINS),
      type: z.enum(PARAMETER_TYPES),
      unit: z.string().nullable(),
      editable: z.boolean(),
      configurable: z.boolean(),
      note: z.string().nullable(),
      value: z.string().nullable(),
      source: z.enum(PARAMETER_SOURCES),
      version: z
        .object({
          effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          proposedBy: z.string(),
          approvedBy: z.string(),
          reason: z.string(),
          publishedAt: isoDate,
        })
        .nullable(),
    }),
  ),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** Fecha de negocio, `YYYY-MM-DD`. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const changeImpactSchema = z.object({
  group: z.enum(RETROACTIVITY_GROUPS),
  reached: z.number().int().nonnegative(),
  outOf: z.number().int().nonnegative(),
  explanation: z.string(),
  removed: z.array(z.string()),
  added: z.array(z.string()),
});

export const previewChangeSchema = z.object({
  impact: changeImpactSchema,
  violations: z.array(z.object({ invariant: z.string(), keys: z.array(z.string()) })),
});

const staffActorSchema = z.object({ staffId: z.string(), email: z.string().nullable() });

export const parameterProposalSchema = z.object({
  id: z.uuid(),
  parameterKey: z.string(),
  value: z.string(),
  effectiveFrom: z.string().regex(DAY),
  reason: z.string(),
  status: z.enum(PROPOSAL_STATUSES),
  proposedBy: staffActorSchema,
  proposedAt: isoDate,
  expiresAt: isoDate,
  decidedBy: staffActorSchema.nullable(),
  decidedAt: isoDate.nullable(),
  decisionReason: z.string().nullable(),
});

export const parameterProposalsSchema = z.object({
  items: z.array(parameterProposalSchema),
  nextCursor: z.string().nullable(),
});

export const parameterVersionsSchema = z.object({
  items: z.array(
    z.object({
      kind: z.enum(HISTORY_KINDS),
      state: z.enum(HISTORY_STATES),
      effectiveFrom: z.string().regex(DAY),
      value: z.string(),
      proposedBy: z.string(),
      decidedBy: z.string(),
      reason: z.string(),
      rejectionReason: z.string().nullable(),
      at: isoDate,
    }),
  ),
});

export const cycleRunsPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      startedAt: isoDate,
      finishedAt: isoDate,
      advanced: z.number().int().nonnegative(),
      locked: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      failures: z.array(z.object({ circleId: z.uuid(), reason: z.string() })),
    }),
  ),
  nextCursor: z.string().nullable(),
});
