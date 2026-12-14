import { type Money } from '../../../../shared/domain/value-objects/money';
import { type WaiverReason } from '../../domain/services/late-fee-waiver';

export const DELINQUENCY_WAIVERS = Symbol('DELINQUENCY_WAIVERS');

/** Una condonación registrada (COPAYNI-143). No se edita ni se borra: una corrección es otra. */
export interface DelinquencyWaiver {
  id: string;
  expulsionId: string;
  /** La propuesta que la autorizó; es también su clave de idempotencia. */
  approvalId: string;
  amount: Money;
  reasonCode: WaiverReason;
  note: string | null;
  createdAt: Date;
  /** Quién la aprobó, para que la vista pueda mostrarlo junto al motivo. */
  approvedBy: string | null;
}

export interface DelinquencyWaiversPort {
  /**
   * Registra la condonación de una aprobación. Si esa aprobación ya tenía una, devuelve la que
   * había y no crea otra: dos personas aprobando a la vez no condonan dos veces.
   */
  record(waiver: {
    expulsionId: string;
    approvalId: string;
    amount: Money;
    reasonCode: WaiverReason;
    note: string | null;
  }): Promise<DelinquencyWaiver>;
  /** Lo ya condonado de una deuda, para saber cuánto queda del cargo. */
  waivedFor(expulsionId: string): Promise<Money | null>;
  /** Las condonaciones de una deuda, de la más reciente a la más antigua. */
  listFor(expulsionId: string): Promise<DelinquencyWaiver[]>;
}
