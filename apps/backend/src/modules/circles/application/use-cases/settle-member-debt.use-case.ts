import { Inject, Injectable, Logger } from '@nestjs/common';

import { refundPaidTransaction } from '../../domain/services/period-settlement';
import { LedgerTransaction } from '../../domain/value-objects/ledger-transaction';
import { DISBURSEMENTS, type DisbursementsPort } from '../ports/cycle-payments.port';
import { MEMBER_DEBTS, outstandingOf, type MemberDebtsPort } from '../ports/member-debts.port';

/**
 * Salda la deuda de un expulsado cuando pagó lo vencido más el cargo por mora (COPAYNI-57): el
 * desbloqueo es automático (pending-scope R18). Lo invocará la confirmación del pago cuando
 * exista la pasarela (D1, COPAYNI-34); el desbloqueo manual del back-office, con 4-eyes, usará
 * este mismo caso de uso. Es idempotente: saldar dos veces no falla.
 *
 * Lo recuperado, lo vencido más el cargo por mora, vuelve al fondo de garantía (COPAYNI-58,
 * pending-scope §3.1). Si parte del cargo se condonó (COPAYNI-143) o parte de la deuda se quitó
 * (COPAYNI-144), lo recuperado es lo que la persona de verdad paga: asentar la deuda entera diría
 * que entró al fondo un dinero que nadie cobró.
 *
 * Pagar también **libera la devolución congelada**, si la había (opción X, pending-scope §3.1):
 * era la condición para retenerla, y al dejar de cumplirse el dinero sale sin que nadie tenga que
 * aprobar nada. La deuda y la liberación se escriben en la misma transacción; la transferencia va
 * después y es idempotente por (`circleId`, `userId`), así que un reintento no paga dos veces.
 */
@Injectable()
export class SettleMemberDebtUseCase {
  private readonly logger = new Logger('Circles');

  constructor(
    @Inject(MEMBER_DEBTS) private readonly debts: MemberDebtsPort,
    @Inject(DISBURSEMENTS) private readonly disbursements: DisbursementsPort,
  ) {}

  async execute(command: { userId: string; circleId: string }): Promise<boolean> {
    const { userId, circleId } = command;
    const settled = await this.debts.settle(userId, circleId, (debt) => {
      const recovered = outstandingOf(debt);
      const transactions = [
        LedgerTransaction.create({
          key: `debt_recovered:${circleId}:${userId}`,
          kind: 'debt_recovered',
          circleId,
          entries: [
            { account: 'external', userId, amount: recovered.times(-1) },
            { account: 'guarantee_fund', amount: recovered },
          ],
        }),
      ];
      const released = debt.frozenRefund
        ? refundPaidTransaction({ circleId, userId, refund: debt.frozenRefund })
        : null;
      if (released) transactions.push(released);
      return transactions;
    });
    if (!settled) return false;
    this.logger.log({
      event: 'circles.debt_settled',
      ...command,
      recovered: outstandingOf(settled).amount,
      waived: settled.waived.amount,
      writtenOff: settled.writtenOff.amount,
    });
    if (settled.frozenRefund) {
      await this.disbursements.refund({ userId, circleId, amount: settled.frozenRefund });
      this.logger.log({
        event: 'circles.refund_released',
        ...command,
        amount: settled.frozenRefund.amount,
        reason: 'debt_settled',
      });
    }
    return true;
  }
}
