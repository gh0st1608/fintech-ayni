import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { type AppConfigService } from '../../config/configuration';
import {
  ListSavingPlansUseCase,
  QuoteSavingPlanUseCase,
  SAVING_SETTINGS,
  type SavingSettings,
} from './application/saving.use-cases';
import {
  CollectSavingContributionsUseCase,
  ListMySavingsUseCase,
  PayContributionUseCase,
  SAVING_SUBSCRIPTIONS,
  SubscribeToSavingPlanUseCase,
} from './application/subscription.use-cases';
import { SqlSavingSubscriptions } from './infrastructure/sql-saving-subscriptions';
import { SavingsController } from './presentation/savings.controller';
import { SavingSubscriptionsController } from './presentation/subscriptions.http';
import { ParametersModule } from '../parameters/parameters.module';
import { PaymentsModule } from '../payments/payments.module';
import { UsersModule } from '../users/users.module';

/**
 * Programa de ahorro con cashback (COPAYNI-32, 33 y 79). El catálogo y el cashback los resuelve
 * `SAVING_CATALOG_RESOLVER` con los parámetros vigentes (COPAYNI-133): ya no se construyen al
 * arrancar, así que publicar un plan se nota sin desplegar. La suscripción cobra el primer aporte
 * al confirmar (D5) y la tarea diaria cobra los siguientes con débito automático.
 */
@Module({
  imports: [ParametersModule, PaymentsModule, UsersModule],
  controllers: [SavingsController, SavingSubscriptionsController],
  providers: [
    ListSavingPlansUseCase,
    QuoteSavingPlanUseCase,
    SubscribeToSavingPlanUseCase,
    ListMySavingsUseCase,
    PayContributionUseCase,
    CollectSavingContributionsUseCase,
    { provide: SAVING_SUBSCRIPTIONS, useClass: SqlSavingSubscriptions },
    {
      provide: SAVING_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): SavingSettings => ({
        timeZone: config.get('BUSINESS_TIME_ZONE', { infer: true }),
        // Supuesto aprobado en D5: el primer aporte se cobra al confirmar, en el mes actual.
        startOffsetMonths: 0,
      }),
    },
  ],
  exports: [CollectSavingContributionsUseCase],
})
export class SavingsModule {}
