import { type Money } from '../../../../shared/domain/value-objects/money';
import { type WriteOffReason } from '../../domain/services/debt-writeoff';

export const DEBT_WRITEOFFS = Symbol('DEBT_WRITEOFFS');

/** Una quita registrada (COPAYNI-144). No se edita ni se borra: una corrección es otra quita. */
export interface DebtWriteOff {
  id: string;
  expulsionId: string;
  /** La propuesta que la autorizó; es también su clave de idempotencia. */
  approvalId: string;
  amount: Money;
  reasonCode: WriteOffReason;
  note: string | null;
  createdAt: Date;
  /** Quién la aprobó, para mostrarlo junto al motivo. */
  approvedBy: string | null;
}

/** La quita registrada y si con ella la deuda quedó cerrada. */
export interface RecordedWriteOff {
  writeOff: DebtWriteOff;
  /** `true` si el saldo llegó a cero y la deuda quedó cerrada por quita. */
  closedDebt: boolean;
}

export interface DebtWriteOffsPort {
  /**
   * Registra la quita de una aprobación y, si con ella el saldo llega a cero, cierra la deuda en
   * la misma transacción. Si esa aprobación ya tenía quita, devuelve la que había.
   */
  record(writeOff: {
    expulsionId: string;
    approvalId: string;
    amount: Money;
    reasonCode: WriteOffReason;
    note: string | null;
  }): Promise<RecordedWriteOff>;
  /** Lo ya quitado de una deuda, para saber cuánto queda de saldo. `null` si no hubo quitas. */
  writtenOffFor(expulsionId: string): Promise<Money | null>;
  /** Las quitas de una deuda, de la más reciente a la más antigua. */
  listFor(expulsionId: string): Promise<DebtWriteOff[]>;
}
