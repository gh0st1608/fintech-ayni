import { Module } from '@nestjs/common';

import { ParametersModule } from '../parameters/parameters.module';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { type AppConfigService } from '../../config/configuration';
import { CIRCLE_CYCLE_REPOSITORY } from './application/ports/circle-cycle-repository.port';
import { CIRCLE_REPOSITORY } from './application/ports/circle-repository.port';
import { CIRCLE_START_PROPOSALS } from './application/ports/start-proposals.port';
import {
  ListStartProposalsUseCase,
  RespondStartProposalUseCase,
} from './application/use-cases/start-proposal.use-cases';
import { SqlStartProposalsRepository } from './infrastructure/persistence/typeorm/sql-start-proposals.repository';
import { CONTRIBUTIONS, DISBURSEMENTS } from './application/ports/cycle-payments.port';
import { PayoutsModule } from '../payouts/payouts.module';
import { JOIN_CONFIG_REPOSITORY } from './application/ports/join-config-repository.port';
import { JOIN_ELIGIBILITY } from './application/ports/join-eligibility.port';
import { MEMBER_HISTORY } from './application/ports/member-history.port';
import { PAYMENTS_QUERY } from './application/ports/payments-query.port';
import { GetPaymentSummaryUseCase } from './application/use-cases/get-payment-summary.use-case';
import { GetPaymentStreakUseCase } from './application/use-cases/get-payment-streak.use-case';
import { GetTransactionUseCase } from './application/use-cases/get-transaction.use-case';
import { ListTransactionsUseCase } from './application/use-cases/list-transactions.use-case';
import { GetPayoutEligibilityUseCase } from './application/use-cases/get-payout-eligibility.use-case';
import { ReleaseUnsignedMembershipsUseCase } from './application/use-cases/release-unsigned-memberships.use-case';
import { PAYMENT_SETTINGS } from './application/ports/payment-settings.port';
import {
  GetPaymentSettingsUseCase,
  UpdatePaymentSettingsUseCase,
} from './application/use-cases/payment-settings.use-cases';
import { TypeOrmPaymentSettings } from './infrastructure/persistence/typeorm/typeorm-payment-settings.repository';
import { TypeOrmPaymentsQuery } from './infrastructure/persistence/typeorm/typeorm-payments-query';
import { MyPaymentsController } from './presentation/http/controllers/my-payments.controller';
import {
  InstallmentSettlement,
  PayInstallmentUseCase,
  ReconcilePaymentUseCase,
} from './application/use-cases/pay-installment.use-cases';
import {
  MercadoPagoWebhookController,
  WEBHOOK_SETTINGS,
  type WebhookSettings,
} from './presentation/http/controllers/mercadopago-webhook.controller';
import { SetCirclePauseUseCase } from './application/use-cases/set-circle-pause.use-case';
import { AdminCirclesController } from './presentation/http/controllers/admin-circles.controller';
import { AdminFinanceController } from './presentation/http/controllers/admin-finance.controller';
import { AdminFundApprovalsController } from './presentation/http/controllers/admin-fund-approvals.controller';
import { STAFF_APPROVALS } from './application/ports/staff-approvals.port';
import {
  DecideApprovalUseCase,
  ListApprovalsUseCase,
  ProposeFundMovementUseCase,
} from './application/use-cases/fund-approvals.use-cases';
import { SqlStaffApprovals } from './infrastructure/persistence/typeorm/sql-staff-approvals';
import { SqlDelinquencyQuery } from './infrastructure/persistence/typeorm/sql-delinquency.query';
import { SqlDelinquencyWaivers } from './infrastructure/persistence/typeorm/sql-delinquency-waivers';
import { SqlDebtWriteOffs } from './infrastructure/persistence/typeorm/sql-debt-writeoffs';
import { SqlRefundReleases } from './infrastructure/persistence/typeorm/sql-refund-releases';
import { SqlExpulsionReversals } from './infrastructure/persistence/typeorm/sql-expulsion-reversals';
import { DELINQUENCY_WAIVERS } from './application/ports/delinquency-waivers.port';
import { DEBT_WRITEOFFS } from './application/ports/debt-writeoffs.port';
import { REFUND_RELEASES } from './application/ports/refund-releases.port';
import { EXPULSION_REVERSALS } from './application/ports/expulsion-reversals.port';
import {
  DecideLateFeeWaiverUseCase,
  ListLateFeeWaiverProposalsUseCase,
  ProposeLateFeeWaiverUseCase,
} from './application/use-cases/late-fee-waivers.use-cases';
import {
  DecideDebtWriteOffUseCase,
  ListDebtWriteOffProposalsUseCase,
  ProposeDebtWriteOffUseCase,
} from './application/use-cases/debt-writeoffs.use-cases';
import {
  DecideRefundReleaseUseCase,
  ListRefundReleaseProposalsUseCase,
  ProposeRefundReleaseUseCase,
} from './application/use-cases/refund-releases.use-cases';
import {
  DecideExpulsionReversalUseCase,
  ListExpulsionReversalProposalsUseCase,
  ProposeExpulsionReversalUseCase,
} from './application/use-cases/expulsion-reversals.use-cases';
import { AdminDelinquencyController } from './presentation/http/controllers/admin-delinquency.controller';
import {
  DELINQUENCY_QUERY,
  GetDebtDetailUseCase,
  ListDelinquencyUseCase,
} from './application/use-cases/admin-delinquency.use-cases';
import { SqlReceiptDetails } from './infrastructure/persistence/typeorm/sql-receipt-details';
import { PdfReceiptRenderer } from './infrastructure/pdf-receipt-renderer';
import { TransactionReceiptController } from './presentation/http/controllers/transaction-receipt.controller';
import {
  GetTransactionReceiptUseCase,
  RECEIPT_DETAILS,
  RECEIPT_RENDERER,
  RECEIPT_SETTINGS,
  type ReceiptSettings,
} from './application/use-cases/transaction-receipt.use-case';
import { AdminCycleRunsController } from './presentation/http/controllers/admin-cycle-runs.controller';
import { CYCLE_RUNS } from './application/ports/cycle-runs.port';
import { SqlCycleRuns } from './infrastructure/persistence/typeorm/sql-cycle-runs';
import { ADMIN_FINANCE_QUERY } from './application/ports/admin-finance-query.port';
import {
  GetGuaranteeFundUseCase,
  ListInstallmentsUseCase,
  ListPayoutsUseCase,
} from './application/use-cases/admin-finance.use-cases';
import { SqlAdminFinanceQuery } from './infrastructure/persistence/typeorm/sql-admin-finance.query';
import { ADMIN_CIRCLES_QUERY } from './application/ports/admin-circles-query.port';
import { MY_CIRCLE_CALENDAR } from './application/ports/my-circle-calendar.port';
import {
  GetAdminCircleUseCase,
  ListAdminCirclesUseCase,
} from './application/use-cases/admin-circles.use-cases';
import { SqlAdminCirclesQuery } from './infrastructure/persistence/typeorm/sql-admin-circles.query';
import { SqlMyCircleCalendarQuery } from './infrastructure/persistence/typeorm/sql-my-circle-calendar.query';
import { TypeOrmMemberHistory } from './infrastructure/persistence/typeorm/typeorm-member-history.repository';
import { MEMBER_DEBTS } from './application/ports/member-debts.port';
import { FUND_METRICS, GUARANTEE_FUND } from './application/ports/guarantee-fund.port';
import { CheckGuaranteeFundUseCase } from './application/use-cases/check-guarantee-fund.use-case';
import { RecordFundMovementUseCase } from './application/use-cases/record-fund-movement.use-case';
import { OtelFundMetrics } from './infrastructure/observability/otel-fund-metrics';
import { TypeOrmGuaranteeFund } from './infrastructure/persistence/typeorm/typeorm-guarantee-fund.repository';
import { GetAvailableSlotsUseCase } from './application/use-cases/get-available-slots.use-case';
import { ListCircleAlternativesUseCase } from './application/use-cases/list-circle-alternatives.use-case';
import { AdvanceCircleCyclesUseCase } from './application/use-cases/advance-circle-cycles.use-case';
import { GetInstallmentOptionsUseCase } from './application/use-cases/get-installment-options.use-case';
import { GetJoinConfigUseCase } from './application/use-cases/get-join-config.use-case';
import { GetOriginationPermissionUseCase } from './application/use-cases/get-origination-permission.use-case';
import { GetMyCircleUseCase } from './application/use-cases/get-my-circle.use-case';
import { JoinCircleUseCase } from './application/use-cases/join-circle.use-case';
import {
  IssueCircleInvitationUseCase,
  ListCircleInvitationsUseCase,
  RevokeCircleInvitationUseCase,
} from './application/use-cases/circle-invitations.use-cases';
import {
  AcceptCircleInvitationUseCase,
  DeclineCircleInvitationUseCase,
  PreviewCircleInvitationUseCase,
} from './application/use-cases/circle-invitation-entry.use-cases';
import { ListMyCirclesUseCase } from './application/use-cases/list-my-circles.use-case';
import { SettleMemberDebtUseCase } from './application/use-cases/settle-member-debt.use-case';
import { ListRecommendedCirclesUseCase } from './application/use-cases/list-recommended-circles.use-case';
import { AgreementsModule } from '../agreements/agreements.module';
import { DocumentsModule } from '../documents/documents.module';
import { ProvisionalJoinEligibility } from './infrastructure/eligibility/provisional-join-eligibility';
import {
  FakeCyclePayments,
  GatewayCyclePayments,
  UnconfiguredCyclePayments,
} from './infrastructure/payments/cycle-payments';
import { PaymentsModule } from '../payments/payments.module';
import { ReferralsModule } from '../referrals/referrals.module';
import { ReferralDiscounts } from './application/use-cases/referral-discounts';
import { CollectInstallmentUseCase } from '../payments/application/use-cases/collect-installment.use-case';
import { ParameterJoinConfigRepository } from './infrastructure/persistence/parameter-join-config.repository';
import { CircleMembershipEntity } from './infrastructure/persistence/typeorm/circle-membership.entity';
import { CircleInvitationEntity } from './infrastructure/persistence/typeorm/circle-invitation.entity';
import { CircleQueueEntryEntity } from './infrastructure/persistence/typeorm/circle-queue-entry.entity';
import { TypeOrmCircleQueueRepository } from './infrastructure/persistence/typeorm/typeorm-circle-queue.repository';
import { CIRCLE_INVITATIONS } from './application/ports/circle-invitations.port';
import { CIRCLE_QUEUE_REPOSITORY } from './application/ports/circle-queue-repository.port';
import {
  GetMyCircleQueueUseCase,
  JoinCircleQueueUseCase,
  LeaveCircleQueueUseCase,
} from './application/use-cases/circle-queue.use-cases';
import { CircleEntity } from './infrastructure/persistence/typeorm/circle.entity';
import { TypeOrmCircleCycleRepository } from './infrastructure/persistence/typeorm/typeorm-circle-cycle.repository';
import { TypeOrmCircleInvitationsRepository } from './infrastructure/persistence/typeorm/typeorm-circle-invitations.repository';
import { TypeOrmCircleRepository } from './infrastructure/persistence/typeorm/typeorm-circle.repository';
import { TypeOrmMemberDebts } from './infrastructure/persistence/typeorm/typeorm-member-debts.repository';
import { CircleInvitationsController } from './presentation/http/controllers/circle-invitations.controller';
import { InvitationsController } from './presentation/http/controllers/invitations.controller';
import { CirclesController } from './presentation/http/controllers/circles.controller';
import { MyCirclesController } from './presentation/http/controllers/my-circles.controller';

@Module({
  imports: [
    ParametersModule,
    TypeOrmModule.forFeature([
      CircleEntity,
      CircleMembershipEntity,
      CircleQueueEntryEntity,
      CircleInvitationEntity,
    ]),
    PayoutsModule,
    PaymentsModule,
    ReferralsModule,
    DocumentsModule,
    AgreementsModule,
  ],
  controllers: [
    CirclesController,
    CircleInvitationsController,
    InvitationsController,
    MyCirclesController,
    MyPaymentsController,
    MercadoPagoWebhookController,
    AdminCirclesController,
    AdminFinanceController,
    AdminFundApprovalsController,
    AdminDelinquencyController,
    TransactionReceiptController,
    AdminCycleRunsController,
  ],
  providers: [
    GetJoinConfigUseCase,
    GetOriginationPermissionUseCase,
    GetInstallmentOptionsUseCase,
    GetAvailableSlotsUseCase,
    ListCircleAlternativesUseCase,
    JoinCircleUseCase,
    // La cola de una cesta (COPAYNI-157): la junta nace con todos sus integrantes. La enciende
    // CIRCLE_ORIGINATION_MODE=queue; mientras siga en immediate, sus endpoints responden que
    // está deshabilitada.
    JoinCircleQueueUseCase,
    LeaveCircleQueueUseCase,
    GetMyCircleQueueUseCase,
    TypeOrmCircleQueueRepository,
    { provide: CIRCLE_QUEUE_REPOSITORY, useExisting: TypeOrmCircleQueueRepository },
    // Invitar a una junta privada (COPAYNI-161): una invitación por persona, de un solo uso,
    // y solo quien abrió la junta las emite, las ve y las anula.
    IssueCircleInvitationUseCase,
    ListCircleInvitationsUseCase,
    RevokeCircleInvitationUseCase,
    PreviewCircleInvitationUseCase,
    AcceptCircleInvitationUseCase,
    DeclineCircleInvitationUseCase,
    TypeOrmCircleInvitationsRepository,
    { provide: CIRCLE_INVITATIONS, useExisting: TypeOrmCircleInvitationsRepository },
    ListMyCirclesUseCase,
    ListRecommendedCirclesUseCase,
    // Ciclo mensual (COPAYNI-56): lo ejecuta la tarea programada dist/jobs/circle-cycle.js.
    AdvanceCircleCyclesUseCase,
    TypeOrmCircleCycleRepository,
    { provide: CIRCLE_CYCLE_REPOSITORY, useExisting: TypeOrmCircleCycleRepository },
    ListStartProposalsUseCase,
    RespondStartProposalUseCase,
    SqlStartProposalsRepository,
    { provide: CIRCLE_START_PROPOSALS, useExisting: SqlStartProposalsRepository },
    // Fondo de garantía (COPAYNI-58, R16): alerta de saldo y movimientos manuales del back-office.
    CheckGuaranteeFundUseCase,
    RecordFundMovementUseCase,
    ProposeFundMovementUseCase,
    ListApprovalsUseCase,
    DecideApprovalUseCase,
    { provide: STAFF_APPROVALS, useClass: SqlStaffApprovals },
    TypeOrmGuaranteeFund,
    { provide: GUARANTEE_FUND, useExisting: TypeOrmGuaranteeFund },
    { provide: FUND_METRICS, useClass: OtelFundMetrics },
    // Deudas por impago (COPAYNI-57): bloquean la unión hasta saldarse.
    SettleMemberDebtUseCase,
    TypeOrmMemberDebts,
    { provide: MEMBER_DEBTS, useExisting: TypeOrmMemberDebts },
    {
      // Pasarela pendiente (D1, COPAYNI-34): solo pagos simulados o ninguno.
      provide: CONTRIBUTIONS,
      inject: [ConfigService, CollectInstallmentUseCase, ReferralDiscounts],
      useFactory: (
        config: AppConfigService,
        collect: CollectInstallmentUseCase,
        discounts: ReferralDiscounts,
      ) => {
        const adapter = config.get('CIRCLE_PAYMENTS_ADAPTER', { infer: true });
        if (adapter === 'fake') return new FakeCyclePayments();
        if (adapter === 'gateway') return new GatewayCyclePayments(collect, discounts);
        return new UnconfiguredCyclePayments();
      },
    },
    { provide: DISBURSEMENTS, useExisting: CONTRIBUTIONS },
    // Pago de la cuota desde la app y webhooks de Mercado Pago (COPAYNI-63).
    InstallmentSettlement,
    ReferralDiscounts,
    PayInstallmentUseCase,
    ReconcilePaymentUseCase,
    {
      provide: WEBHOOK_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): WebhookSettings => ({
        secret: config.get('MERCADOPAGO_WEBHOOK_SECRET', { infer: true }) ?? null,
      }),
    },
    // Sección Payment de la app (COPAYNI-35).
    GetPaymentSummaryUseCase,
    ListTransactionsUseCase,
    GetTransactionUseCase,
    GetTransactionReceiptUseCase,
    { provide: RECEIPT_DETAILS, useClass: SqlReceiptDetails },
    { provide: RECEIPT_RENDERER, useClass: PdfReceiptRenderer },
    {
      provide: RECEIPT_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): ReceiptSettings => ({
        timeZone: config.get('BUSINESS_TIME_ZONE', { infer: true }),
      }),
    },
    GetPaymentStreakUseCase,
    GetPayoutEligibilityUseCase,
    ReleaseUnsignedMembershipsUseCase,
    GetPaymentSettingsUseCase,
    UpdatePaymentSettingsUseCase,
    TypeOrmPaymentSettings,
    { provide: PAYMENT_SETTINGS, useExisting: TypeOrmPaymentSettings },
    TypeOrmPaymentsQuery,
    { provide: PAYMENTS_QUERY, useExisting: TypeOrmPaymentsQuery },
    // Pausa del admin general (COPAYNI-61). El acceso del personal lo da StaffAccessModule.
    SetCirclePauseUseCase,
    // Lecturas del back-office (docs/backoffice-plan.md, fase 2).
    ListAdminCirclesUseCase,
    GetAdminCircleUseCase,
    SqlAdminCirclesQuery,
    { provide: ADMIN_CIRCLES_QUERY, useExisting: SqlAdminCirclesQuery },
    // Detalle de un círculo para sus miembros (COPAYNI-88).
    GetMyCircleUseCase,
    SqlMyCircleCalendarQuery,
    { provide: MY_CIRCLE_CALENDAR, useExisting: SqlMyCircleCalendarQuery },
    // Finanzas del back-office, solo lectura (docs/backoffice-plan.md, fase 3).
    ListInstallmentsUseCase,
    ListPayoutsUseCase,
    GetGuaranteeFundUseCase,
    { provide: ADMIN_FINANCE_QUERY, useClass: SqlAdminFinanceQuery },
    ListDelinquencyUseCase,
    // El desglose de la deuda que operaciones explica a la persona (COPAYNI-142).
    GetDebtDetailUseCase,
    { provide: DELINQUENCY_QUERY, useClass: SqlDelinquencyQuery },
    // Condonar el cargo por mora con motivo y doble aprobación (COPAYNI-143).
    ProposeLateFeeWaiverUseCase,
    ListLateFeeWaiverProposalsUseCase,
    DecideLateFeeWaiverUseCase,
    { provide: DELINQUENCY_WAIVERS, useClass: SqlDelinquencyWaivers },
    ProposeDebtWriteOffUseCase,
    ListDebtWriteOffProposalsUseCase,
    DecideDebtWriteOffUseCase,
    { provide: DEBT_WRITEOFFS, useClass: SqlDebtWriteOffs },
    ProposeRefundReleaseUseCase,
    ListRefundReleaseProposalsUseCase,
    DecideRefundReleaseUseCase,
    { provide: REFUND_RELEASES, useClass: SqlRefundReleases },
    ProposeExpulsionReversalUseCase,
    ListExpulsionReversalProposalsUseCase,
    DecideExpulsionReversalUseCase,
    { provide: EXPULSION_REVERSALS, useClass: SqlExpulsionReversals },
    // Ejecuciones del ciclo mensual: las guarda la tarea diaria y las lee el back-office.
    { provide: CYCLE_RUNS, useClass: SqlCycleRuns },
    // Regla de confianza por tipo de turno (COPAYNI-60, valores propuestos de R18).
    TypeOrmMemberHistory,
    { provide: MEMBER_HISTORY, useExisting: TypeOrmMemberHistory },
    // Reglas provisionales de elegibilidad (KYC COPAYNI-47 y pending-scope R5).
    { provide: JOIN_ELIGIBILITY, useClass: ProvisionalJoinEligibility },
    ParameterJoinConfigRepository,
    { provide: JOIN_CONFIG_REPOSITORY, useExisting: ParameterJoinConfigRepository },
    TypeOrmCircleRepository,
    { provide: CIRCLE_REPOSITORY, useExisting: TypeOrmCircleRepository },
  ],
})
export class CirclesModule {}
