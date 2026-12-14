import { Money } from '../../../../shared/domain/value-objects/money';
import { ValidationError } from '../../../../shared/errors/app-error';

/**
 * Quita total o parcial de la deuda de un expulsado (COPAYNI-144).
 *
 * ## Qué es y qué no
 *
 * No se borra la deuda. Se registra una **excepción** con su motivo, igual que la condonación del
 * cargo (COPAYNI-143), y la deuda original sigue a la vista con su importe. La diferencia con esa
 * historia es el alcance: allí el techo es el cargo por mora, aquí es el saldo entero, capital
 * incluido. Por eso el catálogo de motivos es otro: no habla de por qué el cargo no debió
 * aplicarse, sino de por qué esa deuda no se va a cobrar.
 *
 * ## El piso del 5 %
 *
 * El PO fijó (R20) que la penalidad de devolución no baja del 5 % de lo pagado. La regla de esta
 * historia es que una quita no puede dejar al expulsado **recuperando más** de lo que ese piso
 * permite, y conviene decir con precisión cuándo muerde, porque no es siempre.
 *
 * Lo que la persona recupera, en neto, es su devolución congelada menos lo que siga debiendo:
 *
 *     recuperado = devolución − (saldo − quita)
 *
 * y el piso exige `recuperado ≤ pagado − 5 % de pagado`. Como la devolución se calcula al expulsar
 * ya neta de la penalidad congelada de esa junta, y esa penalidad **no baja del piso** mientras la
 * valide el back-office, la desigualdad se cumple sola para cualquier quita que no supere el
 * saldo: el caso normal nunca la viola.
 *
 * Muerde en el caso que sí importa: una junta que congeló una penalidad **por debajo** del piso.
 * El `CHECK` de la base admite de 0 a 10 000 bps y la validación del piso solo mira los valores
 * nuevos, así que una junta antigua puede llevar una penalidad menor. Ahí la devolución ya está
 * por encima de lo que el piso permite, y esta comprobación es lo que impide que una quita lo
 * agrave. Es un invariante, no una rama decorativa: se comprueba porque el día que alguien cambie
 * cómo se calcula la devolución, esto es lo que avisa.
 *
 * Quien **ya cobró el pozo** no tiene devolución que inflar: su quita no puede hacerle recuperar
 * nada, solo dejar de pagar. El piso no le aplica.
 */
export const WRITE_OFF_REASONS = [
  /** No hay forma de contactar a la persona: la gestión de cobro no tiene a quién dirigirse. */
  'unlocatable',
  /** Gestionar el cobro cuesta más que la deuda. */
  'cost_exceeds_debt',
  /** Se llegó a un acuerdo por menos y esta es la parte que no se cobra. */
  'settlement_agreement',
  /** Un error de Ayni: la deuda no debió existir, o no con ese importe. */
  'ayni_error',
  /** Una resolución, un reclamo o un concurso que obliga a no cobrarla. */
  'legal_resolution',
] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];

export const isWriteOffReason = (value: string): value is WriteOffReason =>
  (WRITE_OFF_REASONS as readonly string[]).includes(value);

/** Lo que se registrará al aprobar: unidades menores, como en las columnas y en el ledger. */
export interface DebtWriteOffProposal {
  expulsionId: string;
  amount: number;
  currency: string;
  reasonCode: WriteOffReason;
  /** Nota libre que acompaña al motivo del catálogo; puede ir vacía. */
  note: string | null;
}

/** La posición del expulsado frente al piso: lo que aportó y lo que se le devolverá. */
export interface RefundPosition {
  /** Lo aportado antes de la expulsión; `null` si ya había cobrado el pozo. */
  paid: Money | null;
  /** La devolución congelada, ya neta de la penalidad; `null` si ya había cobrado. */
  refund: Money | null;
}

/**
 * El techo de una quita: el saldo pendiente y, si lo hay, lo que el piso del 5 % deja recuperar.
 *
 * Devuelve el menor de los dos para que la pantalla pueda ofrecer un importe que vaya a pasar, en
 * vez de dejar que la persona lo descubra al enviar.
 */
export function writeOffCeiling(
  outstanding: Money,
  position: RefundPosition,
  floorBps: number,
): Money {
  const { paid, refund } = position;
  if (!paid || !refund) return outstanding;
  // De `recuperado = devolución − (saldo − quita) ≤ pagado − piso` se despeja la quita.
  const allowed = paid.subtract(paid.percentage(floorBps));
  const byFloor = allowed.subtract(refund).add(outstanding);
  if (byFloor.isNegative()) return Money.zero(outstanding.currency);
  return byFloor.amount < outstanding.amount ? byFloor : outstanding;
}

/**
 * Comprueba el importe contra el saldo y contra el piso, en ese orden: superar el saldo es el error
 * común y merece su propio mensaje, aunque el piso también lo cubra.
 */
export function assertWriteOffAllowed(props: {
  amount: Money;
  outstanding: Money;
  position: RefundPosition;
  floorBps: number;
}): void {
  const { amount, outstanding, position, floorBps } = props;
  if (!amount.isPositive()) {
    throw new ValidationError('El importe de la quita tiene que ser mayor que cero', {
      amount: 'invalid',
    });
  }
  if (!amount.hasSameCurrency(outstanding)) {
    throw new ValidationError('La moneda no es la de la deuda', { currency: 'invalid' });
  }
  if (amount.amount > outstanding.amount) {
    throw new ValidationError('No se puede quitar más que el saldo pendiente de la deuda', {
      amount: 'exceeds_outstanding',
      available: String(outstanding.amount),
    });
  }
  const ceiling = writeOffCeiling(outstanding, position, floorBps);
  if (amount.amount > ceiling.amount) {
    throw new ValidationError(
      `La quita dejaría al expulsado recuperando más de lo que la penalidad mínima del` +
        ` ${floorBps / 100} % sobre lo pagado permite`,
      { amount: 'breaches_penalty_floor', available: String(ceiling.amount) },
    );
  }
}
