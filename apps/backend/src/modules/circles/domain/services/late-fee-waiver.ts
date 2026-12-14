import { type Money } from '../../../../shared/domain/value-objects/money';
import { ValidationError } from '../../../../shared/errors/app-error';

/**
 * Condonar o reducir el cargo por mora de una cuota vencida (COPAYNI-143).
 *
 * ## Es una excepción registrada, no una regla editable
 *
 * No se edita el cargo de esa persona. El cargo original queda intacto en `circle_expulsions` y la
 * condonación se guarda aparte, con su motivo. La diferencia importa en una auditoría: un revisor
 * tiene que poder ver que la regla se aplicó y que alguien la excepcionó por un motivo, no un cero
 * sin explicación en la fila de esa persona.
 *
 * ## Qué se puede condonar y qué no
 *
 * Solo el **cargo por mora**, nunca el capital de la cuota. El capital es una quita de deuda, que
 * es otra historia (COPAYNI-144) y tiene otras reglas, empezando por el piso del 5 % de penalidad.
 * Aquí el techo es más simple: lo condonado no puede superar el cargo aplicado, contando lo que ya
 * se condonó antes, porque dos condonaciones parciales no pueden sumar más que el cargo.
 */
export const WAIVER_REASONS = [
  /** La pasarela falló el cobro por su cuenta: el cargo no lo causó la persona. */
  'gateway_failure',
  /** Un error de Ayni: configuración, cálculo o un cobro que no debió intentarse. */
  'ayni_error',
  /** Decisión comercial, sin culpa de nadie. */
  'goodwill',
  /** Una resolución, un reclamo o un acuerdo que obliga a no cobrarlo. */
  'legal_resolution',
] as const;
export type WaiverReason = (typeof WAIVER_REASONS)[number];

export const isWaiverReason = (value: string): value is WaiverReason =>
  (WAIVER_REASONS as readonly string[]).includes(value);

/** Lo que se registrará al aprobar: unidades menores, como en el ledger y en las columnas. */
export interface LateFeeWaiverProposal {
  expulsionId: string;
  amount: number;
  currency: string;
  reasonCode: WaiverReason;
  /** Nota libre del catálogo cerrado más el contexto del caso; puede ir vacía. */
  note: string | null;
}

/**
 * Lo que todavía se puede condonar: el cargo aplicado menos lo ya condonado.
 *
 * Se calcula contra **lo ya condonado** y no solo contra el cargo porque las condonaciones son
 * parciales y acumulables: dos del 60 % sumarían el 120 % del cargo si cada una se comprobara por
 * su cuenta.
 */
export const waivableLateFee = (lateFee: Money, alreadyWaived: Money): Money =>
  lateFee.subtract(alreadyWaived);

/**
 * Comprueba el importe contra el techo. Falla con el importe disponible en los detalles, para que
 * la pantalla pueda decir cuánto queda en vez de solo que no se puede.
 */
export function assertWaivable(amount: Money, available: Money): void {
  if (!amount.isPositive()) {
    throw new ValidationError('El importe a condonar tiene que ser mayor que cero', {
      amount: 'invalid',
    });
  }
  if (!amount.hasSameCurrency(available)) {
    throw new ValidationError('La moneda no es la de la deuda', { currency: 'invalid' });
  }
  if (amount.amount > available.amount) {
    throw new ValidationError(
      'No se puede condonar más que el cargo por mora aplicado',
      // `available` ya descuenta lo condonado antes: es lo que de verdad queda.
      { amount: 'exceeds_late_fee', available: String(available.amount) },
    );
  }
}
