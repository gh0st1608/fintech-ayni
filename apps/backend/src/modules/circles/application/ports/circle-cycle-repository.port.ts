import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Money } from '../../../../shared/domain/value-objects/money';
import { type Period } from '../../../../shared/domain/value-objects/period';
import {
  type CircleCycle,
  type CycleState,
  type DelinquencyPolicy,
  type Installment,
  type PendingRefund,
} from '../../domain/entities/circle-cycle';
import { type SlotPrice } from '../../domain/services/slot-pricing';
import { type StartApproval } from '../../domain/services/start-approval';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';

export const CIRCLE_CYCLE_REPOSITORY = Symbol('CIRCLE_CYCLE_REPOSITORY');

/** Un círculo tal como está guardado; el caso de uso le pone precio a cada miembro. */
export interface StoredCycle {
  circleId: string;
  terms: CircleTerms;
  state: CycleState;
  /** Mes del turno en curso, para informes; `null` si el círculo no está en curso. */
  currentPeriod: Period | null;
  /**
   * Turno en curso tal como está guardado (COPAYNI-126). Ausente mientras la columna esté vacía,
   * y entonces el ciclo lo deriva del mes, igual que el backfill de la expansión (COPAYNI-107).
   */
  currentTurn?: number | null;
  /**
   * La política de mora congelada en la junta (COPAYNI-130). Ausente mientras las columnas estén
   * vacías, y entonces el motor usa la vigente, que es lo que esa junta ya venía usando.
   */
  delinquency?: DelinquencyPolicy | null;
  /** `deductPayIn`: descontar la cuota de su turno de cobro del payout (COPAYNI-38). */
  members: { userId: string; position: number; price?: SlotPrice; deductPayIn?: boolean }[];
  /** Las cuotas del turno en curso. */
  installments: Installment[];
  /**
   * Saldo del fondo de garantía en la moneda del círculo (COPAYNI-58), leído con el fondo
   * bloqueado: dos círculos no pueden gastar el mismo saldo.
   */
  fundBalance: Money;
  /** Devoluciones de los expulsados de este círculo que todavía no se pagaron. */
  pendingRefunds: PendingRefund[];
  /**
   * Cuotas que una reversión devolvió a cobrable (COPAYNI-146). El ciclo no vuelve a expulsar por
   * ellas: su gracia ya venció y, sin esto, la siguiente corrida repetiría la expulsión.
   */
  reinstatedInstallments?: string[];
  /** Desde cuándo está pausado (COPAYNI-61); `null` si no lo está. */
  pausedOn: LocalDate | null;
  /** La propuesta vigente de un círculo en aprobación (COPAYNI-62). */
  approval?: StartApproval | null;
}

export interface CircleCycleRepositoryPort {
  /**
   * Círculos que hay que revisar: en curso, en aprobación, o reuniendo miembros con el mes de inicio
   * ya llegado.
   */
  listToAdvance(today: Period): Promise<string[]>;
  /**
   * Ejecuta `work` con el círculo bloqueado y guarda en la misma transacción el ciclo que
   * devuelve: estado, mes en curso, cuotas y payouts. Devuelve `false` sin ejecutar nada si otra
   * ejecución tiene el círculo bloqueado. Si `work` falla, no se guarda nada. También guarda los
   * movimientos contables (`CircleCycle.ledger`), una sola vez por clave, y marca pagadas las
   * devoluciones (`CircleCycle.refunds`).
   *
   * Con `wait` espera el bloqueo en vez de devolver `false` (la pausa del admin general,
   * COPAYNI-61). Guarda también el calendario corrido (`calendarShift`), la fecha de pausa y los
   * eventos de auditoría (`adminEvents`).
   *
   * También guarda la aprobación del inicio (COPAYNI-62): la propuesta abierta, que borra las
   * respuestas anteriores, los miembros que salieron y, al empezar reducido, las condiciones y los
   * turnos y precios nuevos.
   */
  withLock(
    circleId: string,
    work: (stored: StoredCycle) => Promise<CircleCycle>,
    options?: { wait?: boolean },
  ): Promise<boolean>;
}
