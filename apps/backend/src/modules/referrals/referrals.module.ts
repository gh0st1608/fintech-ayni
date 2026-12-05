import { Module } from '@nestjs/common';

import { REFERRALS } from './application/ports/referral-repository.port';
import {
  ClaimReferralUseCase,
  GetMyReferralUseCase,
  GetReferralSummaryUseCase,
} from './application/use-cases/referral.use-cases';
import { SqlReferralRepository } from './infrastructure/sql-referral.repository';
import { ReferralsController } from './presentation/referrals.controller';
import { ParametersModule } from '../parameters/parameters.module';

/**
 * Referidos e invitaciones (COPAYNI-51 a 53), con las reglas provisionales de R7. El beneficio, el
 * tope de invitados premiados y la base del enlace los resuelve `REFERRAL_SETTINGS_RESOLVER` con
 * los parámetros vigentes (COPAYNI-133), no con la configuración del arranque.
 */
@Module({
  imports: [ParametersModule],
  controllers: [ReferralsController],
  providers: [
    GetMyReferralUseCase,
    ClaimReferralUseCase,
    GetReferralSummaryUseCase,
    SqlReferralRepository,
    { provide: REFERRALS, useExisting: SqlReferralRepository },
  ],
  exports: [REFERRALS],
})
export class ReferralsModule {}
