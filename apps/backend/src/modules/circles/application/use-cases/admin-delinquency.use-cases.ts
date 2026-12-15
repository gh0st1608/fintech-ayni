import { Inject, Injectable } from '@nestjs/common';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { Money } from '../../../../shared/domain/value-objects/money';
import { NotFoundError } from '../../../../shared/errors/app-error';
import {
  debtBreakdown,
  expelledTurnOf,
  type DebtBreakdown,
} from '../../domain/services/debt-breakdown';
import { Cadence } from '../../domain/value-objects/cadence';
import {
  DEBT_WRITEOFFS,
  type DebtWriteOff,
  type DebtWriteOffsPort,
} from '../ports/debt-writeoffs.port';
import {
  DELINQUENCY_WAIVERS,
  type DelinquencyWaiver,
  type DelinquencyWaiversPort,
} from '../ports/delinquency-waivers.port';
import {
  REFUND_RELEASES,
  type RefundRelease,
  type RefundReleasesPort,
} from '../ports/refund-releases.port';
import {
  EXPULSION_REVERSALS,
  type ExpulsionReversal,
  type ExpulsionReversalsPort,
} from '../ports/expulsion-reversals.port';

export const DELINQUENCY_QUERY = Symbol('DELINQUENCY_QUERY');
/** Vistas de la mora (COPAYNI-94): quién está en gracia, expulsados, deudas y devoluciones. */
export const DELINQUENCY_VIEWS = ['grace', 'expelled', 'debts', 'refunds'] as const;
export type DelinquencyView = (typeof DELINQUENCY_VIEWS)[number];

export interface DelinquencyItem {
  /** La cuota (gracia) o la expulsión (las demás vistas). */
  id: string;
  circleId: string;
  member: { userId: string; name: string | null };
  /** `YYYY-MM` del mes de la cuota o de la expulsión. */
  period: string;
  /** Vencimiento (gracia) o fecha de expulsión, `YYYY-MM-DD`. */
  date: string;
  /** Cuota vencida, deuda vencida o devolución, según la vista. */
  amount: Money;
  /** Cargo por mora de la deuda; `null` en las demás vistas. */
  lateFee: Money | null;
  /**
   * Cargo condonado con doble aprobación (COPAYNI-143); `null` donde no hay cargo que condonar.
   *
   * Va aparte y no descontado de `lateFee`: el cargo aplicado sigue siendo el que la regla aplicó,
   * y lo condonado es una excepción con su motivo. Lo que ya viene neto es `pending`.
   */
  waived: Money | null;
  /**
   * Quitado de la deuda con doble aprobación (COPAYNI-144); `null` donde no hay deuda que quitar.
   *
   * Como lo condonado, va aparte: la deuda que se registró al expulsar sigue siendo la que se ve.
   */
  writtenOff: Money | null;
  /** Cuándo quedó cerrada por quita, si lo está. Cerrada por quita no es saldada. */
  writtenOffAt: Date | null;
  /**
   * Cuándo quedó congelada la devolución de esa persona (opción X, pending-scope §3.1); `null` si
   * no lo está. En la vista de devoluciones distingue la que está retenida de la que todavía no
   * vence porque la junta no cerró: las dos están sin pagar y no son lo mismo.
   */
  refundFrozenAt: Date | null;
  /**
   * Cuándo se revirtió la expulsión (COPAYNI-146); `null` si sigue en pie.
   *
   * La fila no desaparece del listado: la expulsión ocurrió y su rastro importa. Lo que cambia es
   * que deja de sumar en `pending`, porque no hay nada que cobrar ni que devolver.
   */
  revertedAt: Date | null;
  /** Cuándo se saldó la deuda o se pagó la devolución; `null` si sigue pendiente. */
  settledAt: Date | null;
  /** Último día de gracia (solo la vista de gracia). */
  graceEndsOn: string | null;
}

export interface DelinquencyPage {
  items: DelinquencyItem[];
  nextCursor: string | null;
  /** Lo pendiente (monto más cargo, menos lo condonado y lo quitado) por moneda, en la vista. */
  pending: Money[];
  /**
   * Lo quitado por moneda, en toda la vista (COPAYNI-144): su total propio, aparte del pendiente.
   *
   * Va separado y no restado a secas porque una quita no es un cobro: finanzas tiene que poder
   * decir cuánta deuda se dejó de cobrar y por qué, no solo que el pendiente bajó.
   */
  writtenOff: Money[];
}

/**
 * Una deuda tal y como está guardada, con los insumos para recomponerla (COPAYNI-142).
 *
 * `overdue` y `lateFee` son el dato autoritativo: es el total que la vista ya mostraba. Lo demás
 * son los ingredientes congelados con los que `debtBreakdown` lo descompone.
 */
export interface StoredDebt {
  id: string;
  circleId: string;
  member: { userId: string; name: string | null };
  /** `YYYY-MM` de la cuota que causó la expulsión. */
  period: string;
  /** `YYYY-MM-DD`. */
  expelledOn: string;
  /** Turno del miembro: dice si ya había cobrado el pozo. */
  position: number;
  overdue: Money;
  lateFee: Money;
  settledAt: Date | null;
  /** Cuándo quedó cerrada por quita (COPAYNI-144); `null` si no lo está. */
  writtenOffAt: Date | null;
  /**
   * Lo que aportó antes de la expulsión; `null` si ya había cobrado el pozo.
   *
   * Va aquí porque es un insumo del piso del 5 % (COPAYNI-144), no del desglose: sin él no se
   * puede saber cuánto llega a recuperar la persona si se le quita la deuda.
   */
  paid: Money | null;
  /** Su devolución, ya neta de la penalidad; `null` si ya había cobrado. */
  refund: Money | null;
  /** Cuándo se congeló esa devolución por deuda viva; `null` si no se congeló. */
  refundFrozenAt: Date | null;
  /** Cuándo se pagó; `null` si sigue sin pagarse, congelada o porque la junta no ha cerrado. */
  refundedAt: Date | null;
  /** Cuotas del precio congelado; `null` solo si la expulsión no tiene membresía que leer. */
  installments: Money[] | null;
  retention: Money;
  /** `YYYY-MM-DD` del arranque de la junta. */
  startsOn: string;
  cadence: string;
  turns: number;
  /**
   * Estado del ciclo de la junta. Hace falta para poder negar una liberación (COPAYNI-145)
   * diciendo **por qué**: una devolución solo se retiene al cerrar, así que mientras la junta siga
   * en curso no hay nada que liberar, y eso no es lo mismo que no tener devolución.
   */
  cycleState: string;
  /** Cuándo se revirtió la expulsión (COPAYNI-146); `null` si sigue en pie. */
  revertedAt: Date | null;
  /**
   * La cuota impaga que causó la expulsión, para poder devolverla a cobrable al revertir
   * (COPAYNI-146). `null` cuando ya no hay ninguna: la reversión la soltó, o alguien la pagó.
   */
  installmentId: string | null;
  /**
   * La retención que la expulsión movió al fondo (COPAYNI-60), **leída del ledger**. Revertir la
   * devuelve, y recalcularla desde el precio del slot daría la del turno y no la que se aplicó.
   * Cero para quien no había cobrado su pozo.
   */
  retentionApplied: Money;
  /**
   * Otro miembro ocupa ese turno (COPAYNI-59). Es lo que hace imposible reponer al expulsado, y
   * se informa para poder decirlo en lugar de fallar contra el único de la base.
   */
  turnTaken: boolean;
}

/** La deuda con su desglose, o sin él si no se pudo recomponer de forma que cuadre. */
export interface DebtDetail {
  id: string;
  circleId: string;
  member: { userId: string; name: string | null };
  period: string;
  expelledOn: string;
  settledAt: Date | null;
  total: Money;
  /**
   * El cargo por mora **aplicado**, tal como está guardado. Va también fuera del desglose porque
   * es el techo de una condonación (COPAYNI-143) y hay que conocerlo aunque el desglose no se
   * haya podido recomponer.
   */
  lateFee: Money;
  breakdown: DebtBreakdown | null;
  /** Lo condonado del cargo por mora, cero si no hubo condonaciones. */
  waived: Money;
  /** Lo quitado de la deuda (COPAYNI-144), cero si no hubo quitas. */
  writtenOff: Money;
  /** `total - waived - writtenOff`: lo que de verdad queda por cobrar. */
  outstanding: Money;
  /** Cada condonación con su motivo y su aprobador, de la más reciente. */
  waivers: DelinquencyWaiver[];
  /** Cada quita con su motivo y su aprobador, de la más reciente. */
  writeOffs: DebtWriteOff[];
  /** La deuda quedó cerrada por quita: no se cobra y no bloquea unirse a otra junta. */
  closedByWriteOff: boolean;
  /**
   * Lo que aportó y lo que se le devolverá, los insumos del piso del 5 %; `null` si ya había
   * cobrado el pozo y por tanto no tiene devolución.
   */
  refundPosition: { paid: Money; refund: Money } | null;
  /**
   * La devolución está congelada por esta misma deuda y sigue sin pagarse (opción X): cobrar la
   * deuda la libera sola, y finanzas puede liberarla antes con doble aprobación (COPAYNI-145).
   */
  frozenRefund: Money | null;
  /**
   * Las liberaciones a mano de esa devolución, con su motivo y su aprobador (COPAYNI-145). Como
   * mucho hay una: una devolución se libera una vez. Va aquí porque el motivo es lo que explica
   * por qué salió un dinero cuya deuda sigue abierta.
   */
  refundReleases: RefundRelease[];
  /**
   * Cuándo se revirtió la expulsión (COPAYNI-146); `null` si sigue en pie. Con esto la deuda deja
   * de contar y la persona vuelve a la junta, así que es lo que explica un saldo en cero sin
   * cobro ni quita.
   */
  revertedAt: Date | null;
  /**
   * Si hoy se puede revertir, y si no, por qué no. La pantalla lo necesita para ofrecer la acción
   * sin tener que repetir las reglas del backend, que son las que mandan.
   */
  reversible: { can: boolean; blockedBy: ReversalBlocker | null };
  /** Las reversiones de esa expulsión, con su motivo y su aprobador. Como mucho hay una. */
  expulsionReversals: ExpulsionReversal[];
}

export interface DelinquencyQueryPort {
  list(filter: {
    view: DelinquencyView;
    today: string;
    graceDays: number;
    limit: number;
    cursor: string | null;
  }): Promise<DelinquencyPage>;
  /** Una deuda por el id de su expulsión, con los insumos del desglose. */
  debt(expulsionId: string): Promise<StoredDebt | null>;
}

/**
 * `GET /admin/v1/delinquency?view=` (COPAYNI-94, fase 3 del back-office): solo lectura. La mora
 * de COPAYNI-57 (gracia, expulsión, deuda con cargo y devolución) a la vista del personal.
 */
@Injectable()
export class ListDelinquencyUseCase {
  constructor(
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly settings: CycleSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(filter: {
    view: DelinquencyView;
    limit: number;
    cursor: string | null;
  }): Promise<DelinquencyPage> {
    // La gracia **vigente** (COPAYNI-133): esta pantalla informa de la situación de hoy, y lo que
    // el motor aplica a cada junta es su política congelada, que la consulta lee de la fila.
    const { timeZone, delinquency } = await this.settings.current();
    return this.query.list({
      ...filter,
      today: LocalDate.fromDate(this.clock.now(), timeZone).toString(),
      graceDays: delinquency.graceDays,
    });
  }
}

/**
 * `GET /admin/v1/delinquency/debts/:expulsionId` (COPAYNI-142): de qué se compone una deuda.
 *
 * COPAYNI-94 muestra el total, que es un número que operaciones no puede defender en una
 * conversación. Esta vista lo descompone en lo que ya había vencido y lo que todavía no, con el
 * cargo por mora aparte del capital, para poder explicarlo y negociar el pago.
 *
 * El total **no cambia**: es el guardado. El desglose se recompone de los insumos congelados y
 * solo se entrega si suma exactamente ese total; si no, se entrega el total sin desglose antes que
 * un desglose que invite a negociar sobre una cifra equivocada.
 *
 * Lo condonado (COPAYNI-143) va aparte y no toca el total: el cargo que la regla aplicó se sigue
 * viendo, cada condonación trae su motivo y su aprobador, y lo que queda por cobrar es
 * `outstanding`. Un cero sin explicación en la fila de esa persona sería lo contrario de esto.
 *
 * El día de cobro sale de la configuración **vigente** (`dueDay`): las fechas del cronograma se
 * recomponen con la de hoy. Si se publicara otra, las fechas podrían moverse un día; los importes
 * no, y son los que la comprobación de cuadre protege.
 */
/**
 * Por qué una expulsión no se puede revertir hoy (COPAYNI-146). Se informa en el detalle para que
 * la pantalla no ofrezca una acción que va a rebotar, y para que diga **cuál** de los límites es.
 */
export type ReversalBlocker =
  | 'already_reverted'
  | 'turn_taken'
  | 'circle_finished'
  | 'debt_settled'
  | 'debt_written_off'
  | 'no_defaulted_installment';

/** Las mismas condiciones que comprueba el caso de uso, en el orden en que importan. */
function reversibilityOf(debt: StoredDebt): {
  can: boolean;
  blockedBy: ReversalBlocker | null;
} {
  const blockedBy = ((): ReversalBlocker | null => {
    if (debt.revertedAt) return 'already_reverted';
    if (debt.turnTaken) return 'turn_taken';
    if (debt.cycleState === 'finished') return 'circle_finished';
    if (debt.settledAt) return 'debt_settled';
    if (debt.writtenOffAt) return 'debt_written_off';
    if (!debt.installmentId) return 'no_defaulted_installment';
    return null;
  })();
  return { can: blockedBy === null, blockedBy };
}

@Injectable()
export class GetDebtDetailUseCase {
  constructor(
    @Inject(DELINQUENCY_QUERY) private readonly query: DelinquencyQueryPort,
    @Inject(DELINQUENCY_WAIVERS) private readonly waivers: DelinquencyWaiversPort,
    @Inject(DEBT_WRITEOFFS) private readonly writeOffs: DebtWriteOffsPort,
    @Inject(REFUND_RELEASES) private readonly releases: RefundReleasesPort,
    @Inject(EXPULSION_REVERSALS) private readonly reversals: ExpulsionReversalsPort,
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly settings: CycleSettingsResolverPort,
  ) {}

  async execute(expulsionId: string): Promise<DebtDetail> {
    const debt = await this.query.debt(expulsionId);
    if (!debt) throw new NotFoundError('No existe esa deuda', 'DEBT_NOT_FOUND');
    const [{ dueDay }, waivers, writeOffs, refundReleases, expulsionReversals] = await Promise.all([
      this.settings.current(),
      this.waivers.listFor(expulsionId),
      this.writeOffs.listFor(expulsionId),
      this.releases.listFor(expulsionId),
      this.reversals.listFor(expulsionId),
    ]);
    const total = debt.overdue.add(debt.lateFee);
    // Se suma de las filas en vez de preguntar el total aparte: así el importe y el detalle que lo
    // explica salen de la misma lectura y no pueden discrepar.
    const sum = (amounts: { amount: Money }[]): Money =>
      amounts.reduce((acc, { amount }) => acc.add(amount), Money.zero(total.currency));
    const waived = sum(waivers);
    const writtenOff = sum(writeOffs);
    return {
      id: debt.id,
      circleId: debt.circleId,
      member: debt.member,
      period: debt.period,
      expelledOn: debt.expelledOn,
      settledAt: debt.settledAt,
      total,
      lateFee: debt.lateFee,
      breakdown: breakdownOf(debt, dueDay),
      waived,
      writtenOff,
      outstanding: total.subtract(waived).subtract(writtenOff),
      waivers,
      writeOffs,
      closedByWriteOff: debt.writtenOffAt !== null,
      refundPosition: debt.paid && debt.refund ? { paid: debt.paid, refund: debt.refund } : null,
      frozenRefund: debt.refund && debt.refundFrozenAt && !debt.refundedAt ? debt.refund : null,
      refundReleases,
      revertedAt: debt.revertedAt,
      reversible: reversibilityOf(debt),
      expulsionReversals,
    };
  }
}

/** Recompone el desglose, o `null` si no hay precio que leer o la suma no cuadra. */
function breakdownOf(debt: StoredDebt, dueDay: number): DebtBreakdown | null {
  if (!debt.installments) return null;
  const schedule = {
    startsOn: LocalDate.parse(debt.startsOn),
    cadence: Cadence.parse(debt.cadence),
    turns: debt.turns,
    dueDay,
  };
  const expelledOn = LocalDate.parse(debt.expelledOn);
  const expelledTurn = expelledTurnOf({ ...schedule, period: debt.period, expelledOn });
  if (expelledTurn === null) return null;
  return debtBreakdown(
    {
      ...schedule,
      installments: debt.installments,
      retention: debt.retention,
      position: debt.position,
      expelledTurn,
      expelledOn,
      lateFee: debt.lateFee,
    },
    debt.overdue.add(debt.lateFee),
  );
}
