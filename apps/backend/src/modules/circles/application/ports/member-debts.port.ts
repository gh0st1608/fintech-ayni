import { type Money } from '../../../../shared/domain/value-objects/money';
import { type LedgerTransaction } from '../../domain/value-objects/ledger-transaction';

export const MEMBER_DEBTS = Symbol('MEMBER_DEBTS');

/** Deuda de un miembro expulsado por impago (COPAYNI-57). */
export interface MemberDebt {
  circleId: string;
  /** Lo vencido, sin el cargo por mora (`Expulsion.overdue`). */
  overdue: Money;
  lateFee: Money;
  /**
   * Cargo condonado con doble aprobación (COPAYNI-143), cero si no hubo.
   *
   * Va aparte y no descontado de `lateFee` porque el cargo que la regla aplicó se sigue viendo en
   * el back-office. Lo que se cobra es `overdue + lateFee - waived`: para eso está `outstandingOf`.
   */
  waived: Money;
  /**
   * Quitado de la deuda con doble aprobación (COPAYNI-144), cero si no hubo.
   *
   * También va aparte y por la misma razón que `waived`: la deuda que se registró al expulsar
   * sigue siendo la que se ve, y lo que se dejó de cobrar es una excepción con su motivo.
   */
  writtenOff: Money;
  /**
   * La devolución de esa misma expulsión que el cierre dejó congelada y sigue sin pagar (opción X,
   * pending-scope §3.1); `null` si no hay ninguna —porque la junta no cerró, porque esa persona
   * ya había cobrado su pozo y no tiene devolución, o porque ya se pagó—.
   *
   * No se compensa con la deuda ni se le resta: los dos montos van enteros, cada uno por su lado.
   * Está aquí porque cobrar la deuda la libera, y las dos cosas tienen que pasar juntas o ninguna.
   */
  frozenRefund: Money | null;
}

/**
 * Lo que de verdad queda por cobrar de una deuda: lo vencido más el cargo, menos lo condonado
 * (COPAYNI-143) y lo quitado (COPAYNI-144).
 */
export const outstandingOf = (debt: MemberDebt): Money =>
  debt.overdue.add(debt.lateFee).subtract(debt.waived).subtract(debt.writtenOff);

/**
 * Deudas por impago. Las registra la expulsión, en la misma transacción del ciclo
 * (CircleCycleRepositoryPort); mientras haya una abierta, el usuario no puede unirse a otro
 * círculo.
 */
export interface MemberDebtsPort {
  /** Las deudas del usuario que siguen vivas: ni saldadas ni cerradas por quita. */
  openDebtsOf(userId: string): Promise<MemberDebt[]>;
  /**
   * Marca saldada la deuda del usuario en ese círculo y guarda, en la misma transacción, los
   * movimientos contables que devuelve `recovery` (COPAYNI-58). `null` si no había una abierta.
   *
   * Si esa expulsión tenía la devolución congelada, la misma transacción la da por pagada: es la
   * liberación automática que decidió el PO, y partirla en dos escrituras dejaría a alguien con la
   * deuda saldada y el dinero retenido. La deuda que recibe `recovery` ya trae `frozenRefund` con
   * lo que se acaba de liberar, para que el asiento del pago entre en el mismo movimiento.
   */
  settle(
    userId: string,
    circleId: string,
    recovery: (debt: MemberDebt) => LedgerTransaction[],
  ): Promise<MemberDebt | null>;
}
