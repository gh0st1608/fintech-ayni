import { type Money } from '../../../../shared/domain/value-objects/money';
import { type LedgerTransaction } from '../../domain/value-objects/ledger-transaction';
import { type ReleaseReason } from '../../domain/services/refund-release';

export const REFUND_RELEASES = Symbol('REFUND_RELEASES');

/** Una liberación registrada (COPAYNI-145). No se edita ni se borra: es un hecho con autor. */
export interface RefundRelease {
  id: string;
  expulsionId: string;
  /** La propuesta que la autorizó; es también su clave de idempotencia. */
  approvalId: string;
  amount: Money;
  reasonCode: ReleaseReason;
  note: string | null;
  createdAt: Date;
  /** Quién la aprobó, para mostrarlo junto al motivo. */
  approvedBy: string | null;
}

/** La liberación registrada y qué hay que pagar por ella. */
export interface RecordedRelease {
  release: RefundRelease;
  /**
   * Lo que queda por transferir, o `null` si la devolución ya estaba pagada. Reintentar la misma
   * aprobación devuelve `null` aquí: la liberación que había se devuelve igual, pero no se vuelve
   * a pedir la transferencia.
   */
  toPay: Money | null;
}

export interface RefundReleasesPort {
  /**
   * Registra la liberación de una aprobación y, en la misma transacción, da la devolución por
   * pagada y asienta el movimiento que devuelve `payment`. Si esa aprobación ya tenía liberación,
   * devuelve la que había sin volver a pagar nada.
   *
   * Las tres escrituras van juntas a propósito: una liberación registrada sin el asiento, o un
   * asiento sin la fecha de pago, dejarían la conciliación diciendo cosas distintas sobre el
   * mismo dinero.
   */
  record(
    release: {
      expulsionId: string;
      approvalId: string;
      amount: Money;
      reasonCode: ReleaseReason;
      note: string | null;
    },
    payment: (amount: Money) => LedgerTransaction | null,
  ): Promise<RecordedRelease>;
  /** Las liberaciones de una deuda, de la más reciente. Como mucho hay una. */
  listFor(expulsionId: string): Promise<RefundRelease[]>;
}
