import { type Money } from '../../../../shared/domain/value-objects/money';
import { LedgerTransaction } from '../value-objects/ledger-transaction';

/**
 * Revertir una expulsión causada por un fallo de cobro ajeno al miembro (COPAYNI-146).
 *
 * Se expulsa por una sola cuota fallida y con 3 días corridos de gracia (R20). La regla es dura a
 * propósito, pero una pasarela caída o un vencimiento en feriado la convierten en una expulsión
 * indebida con consecuencias caras (pending-scope P12). Esto la deshace, con motivo y doble
 * aprobación, y **sin borrar nada**: la expulsión sigue en el historial marcada como revertida.
 */

/** Por qué la expulsión no debió ocurrir. Catálogo cerrado: la nota libre va aparte. */
export const REVERSAL_REASONS = [
  /** La pasarela estuvo caída: el cobro nunca llegó a intentarse de verdad. */
  'gateway_outage',
  /** El pago estaba en tránsito y la pasarela lo liquidó después de la gracia. */
  'payment_in_transit',
  /** El vencimiento cayó en feriado o fin de semana y la gracia corrió igual (P12). */
  'grace_on_holiday',
  /** Un error de Ayni causó la expulsión. */
  'ayni_error',
  /** Una resolución legal o de un organismo obliga a reponerlo. */
  'legal_resolution',
] as const;

export type ReversalReason = (typeof REVERSAL_REASONS)[number];

export const isReversalReason = (value: string): value is ReversalReason =>
  (REVERSAL_REASONS as readonly string[]).includes(value);

/**
 * Lo que se revertirá al aprobar. No hay importes que elegir: lo que se deshace está determinado
 * por la expulsión, así que la propuesta solo lleva a qué expulsión apunta y por qué.
 *
 * `installmentId` viaja aquí porque es la cuota que se devolverá a cobrable, y quien aprueba tiene
 * que ver la misma que vio quien propuso: entre una cosa y otra el ciclo pudo avanzar.
 */
export interface ExpulsionReversalProposal {
  expulsionId: string;
  installmentId: string;
  reasonCode: ReversalReason;
  /** Nota libre que acompaña al motivo del catálogo; puede ir vacía. */
  note: string | null;
}

/**
 * Devuelve al miembro la retención que la expulsión le aplicó (COPAYNI-60).
 *
 * Solo existe para quien **ya había cobrado su pozo**: a ese la expulsión le pasó la retención al
 * fondo para cubrir parte de la deuda, y si la expulsión no debió ocurrir, ese dinero tampoco
 * debió moverse. El ledger no se edita: se añade el asiento que deshace el efecto, con su propia
 * clave, de modo que un reintento no lo duplique. Devuelve `null` cuando no hubo retención.
 */
export function retentionReturnedTransaction(props: {
  circleId: string;
  userId: string;
  retention: Money;
}): LedgerTransaction | null {
  const { circleId, userId, retention } = props;
  return LedgerTransaction.transfer({
    key: `retention_returned:${circleId}:${userId}`,
    kind: 'retention_returned',
    from: { account: 'guarantee_fund' },
    to: { account: 'retention_held', userId },
    amount: retention,
    circleId,
  });
}
