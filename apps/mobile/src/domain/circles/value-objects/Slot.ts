import type { Cadence } from '../MyCircleDetail';
import { DomainError } from '@/domain/shared/errors/DomainError';
import { Money } from '@/domain/shared/value-objects/Money';

/** Tipos de turno del Figma (Slot, 55:9377), en el orden en que se muestran. */
export const SLOT_TYPES = ['fastestPayout', 'lowestFees', 'highestReturn'] as const;
export type SlotType = (typeof SLOT_TYPES)[number];

/** Por qué la regla de confianza no le permite el turno al usuario (COPAYNI-60). */
export const SLOT_RESTRICTIONS = ['trustRequired', 'identityRequired', 'incomeRequired'] as const;
export type SlotRestriction = (typeof SLOT_RESTRICTIONS)[number];

/** El backend rechazó el turno por la regla de confianza (SLOT_NOT_ALLOWED). */
export class SlotNotAllowedError extends DomainError {
  readonly code = 'SLOT_NOT_ALLOWED';
}

export class InvalidSlotError extends DomainError {
  readonly code = 'INVALID_SLOT';
}

/** El slot elegido se ocupó mientras el usuario decidía. */
export class SlotNoLongerAvailableError extends DomainError {
  readonly code = 'SLOT_NO_LONGER_AVAILABLE';
}

const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turno de cobro de un Game'ya: el mes en que el miembro recibe el payout. El precio (fee o
 * descuento) lo calcula el backend (pending-scope R1); aquí solo se garantizan las invariantes.
 */
export class Slot {
  private constructor(
    /** 1 = cobra el primer mes del círculo. */
    readonly position: number,
    /** Mes de cobro en formato YYYY-MM. */
    readonly payoutPeriod: string,
    /**
     * Día real de cobro (YYYY-MM-DD), calculado por el servidor (COPAYNI-116).
     *
     * Es lo que se muestra al elegir turno: fuera de la cadencia mensual el mes no distingue un
     * turno de otro, porque cuatro turnos semanales caen en el mismo.
     */
    readonly payoutOn: string,
    readonly type: SlotType,
    /** Fee por cobrar antes (Fastest Payout); cero en los demás. */
    readonly fee: Money,
    /** Descuento en los pay-ins por cobrar al final (Highest Return); cero en los demás. */
    readonly discount: Money,
    readonly available: boolean,
    /** Círculo al que pertenece; `null` si es uno nuevo, que el backend abre al unirse. */
    readonly circleId: string | null,
    /**
     * Puesta al día de una vacante (COPAYNI-59): las cuotas de los meses ya transcurridos,
     * repartidas en sus cuotas hasta el mes de cobro. Cero en un turno normal.
     */
    readonly catchUp: Money,
    /** Parte del payout que se retiene y paga sus últimas cuotas (COPAYNI-60); cero si no. */
    readonly retention: Money,
    /** Motivo por el que el usuario no puede tomarlo; `null` si puede. */
    readonly notAllowedReason: SlotRestriction | null,
  ) {}

  /** La regla de confianza le permite tomarlo. */
  get allowed(): boolean {
    return this.notAllowedReason === null;
  }

  /** Se puede elegir: está libre y la regla de confianza lo permite. */
  get selectable(): boolean {
    return this.available && this.allowed;
  }

  static create(props: {
    position: number;
    payoutPeriod: string;
    /** Un backend anterior no lo envía: entonces se asume el día 1 del mes de cobro. */
    payoutOn?: string;
    type: SlotType;
    fee: Money;
    discount: Money;
    available: boolean;
    circleId?: string | null;
    catchUp?: Money;
    retention?: Money;
    notAllowedReason?: SlotRestriction | null;
  }): Slot {
    const { position, payoutPeriod, type, fee, discount, available } = props;
    if (!Number.isInteger(position) || position < 1) {
      throw new InvalidSlotError(`Invalid slot position: ${position}`);
    }
    if (!PERIOD.test(payoutPeriod)) {
      throw new InvalidSlotError(`Invalid payout period: ${payoutPeriod}`);
    }
    const payoutOn = props.payoutOn ?? `${payoutPeriod}-01`;
    if (!DAY.test(payoutOn)) {
      throw new InvalidSlotError(`Invalid payout date: ${payoutOn}`);
    }
    if (fee.currency !== discount.currency || fee.amount < 0 || discount.amount < 0) {
      throw new InvalidSlotError('Slot fee and discount must be non-negative in one currency');
    }
    const catchUp = props.catchUp ?? Money.of(0, fee.currency);
    const retention = props.retention ?? Money.of(0, fee.currency);
    for (const amount of [catchUp, retention]) {
      if (amount.currency !== fee.currency || amount.amount < 0) {
        throw new InvalidSlotError(
          'Slot catch-up and retention must be non-negative in one currency',
        );
      }
    }
    return new Slot(
      position,
      payoutPeriod,
      payoutOn,
      type,
      fee,
      discount,
      available,
      props.circleId ?? null,
      catchUp,
      retention,
      props.notAllowedReason ?? null,
    );
  }

  /** El día de cobro, para formatearlo con el idioma activo. */
  get payoutDate(): Date {
    const [year, month, day] = this.payoutOn.split('-').map(Number);
    return new Date(year!, month! - 1, day!);
  }
}

export interface SlotGroup {
  type: SlotType;
  /** En orden de cobro; incluye los ocupados para mostrarlos deshabilitados. */
  slots: Slot[];
}

/**
 * Los slots de una junta con sus condiciones reales (COPAYNI-116).
 *
 * Las fechas y la duración las calcula el servidor: la app las muestra tal cual. Fuera de la
 * cadencia mensual no se pueden derivar de los meses, porque cuatro turnos semanales caen en el
 * mismo mes.
 */
export interface SlotsQuote {
  /** Círculo ofrecido; `null` si es uno nuevo, que se crea al unirse. */
  circleId: string | null;
  /**
   * El pozo de la junta ofrecida.
   *
   * El flujo de unión ya lo sabe —lo eligió la persona— y por eso no se leía. Lo lee quien abre
   * una invitación (COPAYNI-162): ahí la junta viene hecha y el pozo es lo primero que hay que
   * ver antes de aceptar.
   */
  payout: Money;
  /** Cuota base de la junta: el pozo repartido entre sus turnos, antes del fee o el descuento. */
  baseInstallment: Money;
  cadence: Cadence;
  /** Cómo se llama un turno: «Mes», «Quincena», «Semana». */
  unit: string;
  turns: number;
  /** `YYYY-MM-DD` del primer turno. */
  startsOnDate: string;
  /** `YYYY-MM-DD` del último turno: cuándo termina la junta. */
  endsOnDate: string;
  /** Días corridos que dura la junta. */
  durationDays: number;
  slots: Slot[];
}
