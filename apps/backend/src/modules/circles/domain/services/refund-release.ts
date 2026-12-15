/**
 * Liberar a mano una devolución retenida (COPAYNI-145).
 *
 * Desde COPAYNI-170 la devolución se retiene mientras la deuda siga viva y se suelta sola al
 * cobrarla. Esto es la excepción: los casos en que retenerla ya no tiene sentido y la deuda no se
 * va a cobrar. Liberar **no cancela ni compensa la deuda**, que sigue entera y visible; lo único
 * que hace es soltar un dinero que ya era de esa persona, neto de su penalidad.
 */

/** Por qué se libera sin haber cobrado. Catálogo cerrado: la nota libre va aparte. */
export const RELEASE_REASONS = [
  /** La deuda se cerró por quita (COPAYNI-144): no hay nada que esperar a cobrar. */
  'debt_written_off',
  /** Se le expulsó por un fallo de la pasarela, no por no querer pagar. */
  'gateway_failure',
  /** Una resolución legal o de un organismo obliga a devolver. */
  'legal_resolution',
  /** Se acordó con la persona liberar la devolución como parte del arreglo. */
  'settlement_agreement',
  /** Un error de Ayni causó la retención. */
  'ayni_error',
] as const;

export type ReleaseReason = (typeof RELEASE_REASONS)[number];

export const isReleaseReason = (value: string): value is ReleaseReason =>
  (RELEASE_REASONS as readonly string[]).includes(value);

/**
 * Lo que se liberará al aprobar: unidades menores, como en las columnas y en el ledger.
 *
 * El importe no se elige. Una devolución se paga entera o no se paga: es una transferencia, no un
 * saldo que se va consumiendo. Viaja en la propuesta para que quien aprueba vea la misma cifra
 * que vio quien propuso, y al aprobar se vuelve a comprobar contra la retenida de verdad.
 */
export interface RefundReleaseProposal {
  expulsionId: string;
  amount: number;
  currency: string;
  reasonCode: ReleaseReason;
  /** Nota libre que acompaña al motivo del catálogo; puede ir vacía. */
  note: string | null;
}
