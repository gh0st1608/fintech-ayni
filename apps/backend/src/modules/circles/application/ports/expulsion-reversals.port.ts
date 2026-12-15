import { type Money } from '../../../../shared/domain/value-objects/money';
import { type ReversalReason } from '../../domain/services/expulsion-reversal';
import { type LedgerTransaction } from '../../domain/value-objects/ledger-transaction';

export const EXPULSION_REVERSALS = Symbol('EXPULSION_REVERSALS');

/** Una reversión registrada (COPAYNI-146). No se edita ni se borra: es un hecho con autor. */
export interface ExpulsionReversal {
  id: string;
  expulsionId: string;
  /** La propuesta que la autorizó; es también su clave de idempotencia. */
  approvalId: string;
  /** La cuota que causó la expulsión, devuelta a cobrable e inmunizada. */
  installmentId: string;
  reasonCode: ReversalReason;
  note: string | null;
  /** La retención que se le devolvió; `null` si no había cobrado su pozo. */
  retentionReturned: Money | null;
  createdAt: Date;
  /** Quién la aprobó, para mostrarlo junto al motivo. */
  approvedBy: string | null;
}

/** La reversión registrada y qué deshizo de verdad. */
export interface RecordedReversal {
  reversal: ExpulsionReversal;
  /**
   * `false` si esa aprobación ya tenía reversión: se devuelve la que había y no se vuelve a
   * deshacer nada. Deshacer dos veces repondría una membresía ya repuesta y, peor, devolvería la
   * retención dos veces.
   */
  applied: boolean;
}

/** El turno ya lo tomó otro miembro (COPAYNI-59), así que la reversión es imposible. */
export class TurnAlreadyTakenError extends Error {
  constructor(readonly position: number) {
    super(`El turno ${String(position)} ya lo tomó otro miembro`);
    this.name = 'TurnAlreadyTakenError';
  }
}

export interface ExpulsionReversalsPort {
  /**
   * Deshace la expulsión **en una sola transacción**: repone la membresía con su turno, marca la
   * expulsión como revertida —con lo que deja de ser deuda y de bloquear—, devuelve la cuota a
   * cobrable y, si la había, asienta la retención que vuelve al miembro.
   *
   * Los cuatro efectos van juntos porque a medias dejan estados que nadie sabe leer: un miembro
   * repuesto que sigue debiendo, o una deuda anulada sin su turno de vuelta. Si el turno ya está
   * ocupado, lanza `TurnAlreadyTakenError` y no aplica nada.
   */
  record(
    reversal: {
      expulsionId: string;
      approvalId: string;
      installmentId: string;
      reasonCode: ReversalReason;
      note: string | null;
    },
    /** El asiento que devuelve la retención, o `null` si esa expulsión no aplicó ninguna. */
    retention: LedgerTransaction | null,
  ): Promise<RecordedReversal>;
  /** Las reversiones de una expulsión, de la más reciente. Como mucho hay una. */
  listFor(expulsionId: string): Promise<ExpulsionReversal[]>;
}
