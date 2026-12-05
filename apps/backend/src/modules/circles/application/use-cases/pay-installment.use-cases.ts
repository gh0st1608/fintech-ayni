import { Inject, Injectable, Logger } from '@nestjs/common';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { ConflictError, NotFoundError } from '../../../../shared/errors/app-error';
import {
  type GatewayPayment,
  PAYMENT_GATEWAY,
  type PaymentGatewayPort,
} from '../../../payments/application/ports/payment-gateway.port';
import {
  ChargeInstallmentUseCase,
  type PayInMethod,
  PaymentRejectedError,
} from '../../../payments/application/use-cases/charge-installment.use-case';
import { CircleCycle } from '../../domain/entities/circle-cycle';
import { quoteOf } from '../../domain/services/slot-pricing';
import {
  CIRCLE_CYCLE_REPOSITORY,
  type CircleCycleRepositoryPort,
} from '../ports/circle-cycle-repository.port';
import { PAYMENTS_QUERY, type PaymentsQueryPort } from '../ports/payments-query.port';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';
import { delinquencyFor } from './cycle-settings';
import { ReferralDiscounts } from './referral-discounts';

/** La cuota no se puede pagar: ya está pagada, la cubre el fondo o la retención, o fue expulsado. */
export class InstallmentNotPayableError extends ConflictError {
  constructor() {
    super('INSTALLMENT_NOT_PAYABLE', 'Esta cuota ya no se puede pagar');
  }
}

export type PaidOutcome = 'paid' | 'already_paid' | 'not_payable';

/**
 * Marca pagada una cuota cobrada fuera del débito automático (pago desde la app o webhook), con
 * el círculo bloqueado como la tarea diaria. Idempotente.
 */
@Injectable()
export class InstallmentSettlement {
  private readonly logger = new Logger('CircleCycle');

  constructor(
    @Inject(CIRCLE_CYCLE_REPOSITORY) private readonly cycles: CircleCycleRepositoryPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
  ) {}

  async markPaid(circleId: string, installmentId: string, paymentId: string): Promise<PaidOutcome> {
    let outcome: PaidOutcome = 'not_payable';
    // Antes del cerrojo: dentro la devolución es sincrónica (COPAYNI-133).
    const settings = await this.cycleSettings.current();
    await this.cycles.withLock(
      circleId,
      (stored) => {
        const cycle = CircleCycle.restore({
          ...stored,
          dueDay: settings.dueDay,
          // La congelada en la junta (COPAYNI-130); si falta, la vigente.
          delinquency: stored.delinquency ?? delinquencyFor(settings, stored.terms.cadence),
          fund: { balance: stored.fundBalance, feeShareBps: settings.fundFeeShareBps },
          members: stored.members.map(({ userId, position, price, deductPayIn }) => ({
            userId,
            position,
            quote: quoteOf(stored.terms, position, price),
            deductPayInFromPayout: deductPayIn ?? false,
          })),
        });
        const installment = cycle.installments.find(({ id }) => id === installmentId);
        if (installment?.status === 'paid') outcome = 'already_paid';
        else if (installment?.status === 'pending' || installment?.status === 'overdue') {
          cycle.recordCollection(installmentId, 'paid');
          outcome = 'paid';
        }
        return Promise.resolve(cycle);
      },
      { wait: true },
    );
    const entry = { circleId, installmentId, paymentId, source: 'pay_in' };
    // Un pago que llega para una cuota que ya no se cobra (expulsado, mes cerrado) se revisa a mano.
    if (outcome === 'not_payable') {
      this.logger.warn({ event: 'circles.cycle.payment_unmatched', ...entry });
    } else {
      this.logger.log({ event: 'circles.cycle.installment_paid', ...entry });
    }
    return outcome;
  }
}

export interface PayInstallmentResult {
  /** `pending`: la pasarela lo procesa; la cuota se marca pagada cuando llegue el webhook. */
  status: 'paid' | 'pending';
  /** Número de operación del recibo: id del pago o de la orden en Mercado Pago, o `referral`. */
  paymentId: string;
  /** Cuándo quedó pagada (para el recibo, D1); `null` mientras está en proceso. */
  paidAt: Date | null;
}

/**
 * `POST /v1/me/installments/:id/pay` (COPAYNI-63): paga desde la app una cuota pendiente o vencida
 * en gracia, con Yape (pide OTP en cada pago) o con una tarjeta guardada.
 */
@Injectable()
export class PayInstallmentUseCase {
  constructor(
    @Inject(PAYMENTS_QUERY) private readonly payments: PaymentsQueryPort,
    @Inject(ChargeInstallmentUseCase) private readonly charge: ChargeInstallmentUseCase,
    @Inject(InstallmentSettlement) private readonly settlement: InstallmentSettlement,
    @Inject(ReferralDiscounts) private readonly discounts: ReferralDiscounts,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(
    principal: Principal,
    command: { installmentId: string; idempotencyKey: string; method: PayInMethod },
  ): Promise<PayInstallmentResult> {
    const installment = await this.payments.installment(command.installmentId);
    if (!installment || installment.userId !== principal.userId) {
      throw new NotFoundError('No se encontró la cuota', 'INSTALLMENT_NOT_FOUND');
    }
    if (installment.expelled || !['pending', 'overdue'].includes(installment.status)) {
      throw new InstallmentNotPayableError();
    }
    // Con saldo de referidos (COPAYNI-53) se cobra la cuota menos el descuento.
    const discount = await this.discounts.quote(principal.userId, installment.amount);
    if (discount.equals(installment.amount)) {
      await this.discounts.apply(installment, discount);
      await this.settlement.markPaid(installment.circleId, installment.id, 'referral');
      return { status: 'paid', paymentId: 'referral', paidAt: this.clock.now() };
    }
    const payment = await this.charge.execute({
      installmentId: installment.id,
      userId: principal.userId,
      amount: installment.amount.subtract(discount),
      description: `Ayni: cuota de ${installment.period.toString()}`,
      idempotencyKey: command.idempotencyKey,
      method: command.method,
    });
    if (payment.status === 'rejected') throw new PaymentRejectedError(payment.statusDetail);
    if (payment.status === 'pending') {
      return { status: 'pending', paymentId: payment.id, paidAt: null };
    }
    await this.discounts.apply(installment, discount);
    await this.settlement.markPaid(installment.circleId, installment.id, payment.id);
    return { status: 'paid', paymentId: payment.id, paidAt: this.clock.now() };
  }
}

/**
 * Webhook de Mercado Pago (COPAYNI-63): ya verificada la firma, consulta el pago en la pasarela
 * (nunca confía en el cuerpo) y, si está aprobado, marca pagada la cuota de su
 * `external_reference`. Idempotente: los reintentos no cambian nada.
 */
@Injectable()
export class ReconcilePaymentUseCase {
  private readonly logger = new Logger('Payments');

  constructor(
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGatewayPort,
    @Inject(PAYMENTS_QUERY) private readonly payments: PaymentsQueryPort,
    @Inject(InstallmentSettlement) private readonly settlement: InstallmentSettlement,
  ) {}

  async execute(paymentId: string): Promise<PaidOutcome | 'ignored'> {
    const payment: GatewayPayment = await this.gateway.getPayment(paymentId);
    const installment = payment.externalReference
      ? await this.payments.installment(payment.externalReference)
      : null;
    if (payment.status !== 'approved' || !installment) {
      this.logger.log({
        event: 'payments.webhook.ignored',
        paymentId,
        status: payment.status,
        matched: installment !== null,
      });
      return 'ignored';
    }
    return this.settlement.markPaid(installment.circleId, installment.id, payment.id);
  }
}
