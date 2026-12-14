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
   * Marca saldada la deuda del usuario en ese círculo y guarda, en la misma transacción, el
   * movimiento contable que devuelve `recovery` (COPAYNI-58). `null` si no había una abierta.
   */
  settle(
    userId: string,
    circleId: string,
    recovery: (debt: MemberDebt) => LedgerTransaction,
  ): Promise<MemberDebt | null>;
}
