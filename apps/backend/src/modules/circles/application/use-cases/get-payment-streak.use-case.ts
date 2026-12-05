import { Inject, Injectable } from '@nestjs/common';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type PaymentStreak, paymentStreak } from '../../domain/services/payment-streak';
import { PAYMENTS_QUERY, type PaymentsQueryPort } from '../ports/payments-query.port';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';

/**
 * Racha de pagos a tiempo del usuario (COPAYNI-82, D11): el icono de fuego de Home. Por ahora
 * solo informativa; usarla en la regla de confianza (R18) es una decisión aparte.
 */
@Injectable()
export class GetPaymentStreakUseCase {
  constructor(
    @Inject(PAYMENTS_QUERY) private readonly payments: PaymentsQueryPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycles: CycleSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(principal: Principal): Promise<PaymentStreak> {
    // La gracia **vigente** (COPAYNI-133): la racha es informativa y se recalcula entera cada
    // vez, así que no hay nada congelado que respetar aquí.
    const { timeZone, delinquency } = await this.cycles.current();
    const history = await this.payments.installmentHistoryOf(principal.userId, timeZone);
    const today = LocalDate.fromDate(this.clock.now(), timeZone);
    return paymentStreak(history, today, delinquency.graceDays);
  }
}
