import type { PayoutMethodType } from '@/domain/payouts/value-objects/PayoutMethod';
import { DomainError } from '@/domain/shared/errors/DomainError';
import type { Money } from '@/domain/shared/value-objects/Money';

import type { CircleVisibility } from './value-objects/CircleVisibility';
import type { JoinDraftRequest } from './JoinedCircle';
import type { Cadence } from './MyCircleDetail';
import type { JoinTarget } from './RecommendedCircle';
import type { InstallmentOption } from './value-objects/InstallmentOption';
import type { Slot } from './value-objects/Slot';

export class IncompleteJoinDraftError extends DomainError {
  readonly code = 'INCOMPLETE_JOIN_DRAFT';
}

/**
 * Borrador inmutable del flujo de unión a un Game'ya. Cada paso devuelve un borrador nuevo y
 * cambiar un paso descarta lo elegido en los siguientes, que dependen de él.
 */
export class JoinCircleDraft {
  private constructor(
    /**
     * Con quién se ahorra (COPAYNI-161). Es el paso 1 y arranca en la pública, que es lo que eran
     * todas las juntas antes.
     *
     * Va **antes** de la frecuencia porque cambia lo que viene después: una privada no se
     * empareja con ninguna junta existente, así que sus turnos se piden de otra forma, y su regla
     * de confianza es la relajada (COPAYNI-168). Elegirla al final obligaría a recalcular el
     * borrador entero, y por eso cambiarla descarta lo mismo que cambiar la frecuencia.
     */
    readonly visibility: CircleVisibility,
    /**
     * Frecuencia elegida (COPAYNI-116). Es el paso 0 y arranca en la mensual, que es la única
     * que existía: cambiarla descarta todo lo elegido después, porque las cuotas, los turnos y
     * las fechas dependen de ella.
     */
    readonly cadence: Cadence,
    readonly payoutAmount: Money | null,
    readonly installment: InstallmentOption | null,
    readonly slot: Slot | null,
    /** Paso 4: método de cobro. Es una preferencia del usuario, así que no depende de los pasos previos. */
    readonly payoutMethod: PayoutMethodType | null = null,
    /** El círculo recomendado de "Join now" (COPAYNI-59); `null` si el backend lo asigna. */
    readonly target: JoinTarget | null = null,
  ) {}

  static empty(): JoinCircleDraft {
    return new JoinCircleDraft('public', 'monthly', null, null, null);
  }

  /**
   * Repetir la misma elección no cambia nada; la otra descarta la cuota y el turno, y suelta el
   * recomendado. El monto se conserva: la cesta elegida es la misma en una junta y en la otra.
   *
   * Descarta por la misma razón que la frecuencia: los turnos ofrecidos y la junta a la que se
   * uniría se recalculan, y un turno elegido en el pool público no es el mismo turno en una junta
   * que todavía no existe. El recomendado se suelta porque llega del pool y es público: una junta
   * privada no se recomienda ni se empareja (COPAYNI-164).
   */
  withVisibility(visibility: CircleVisibility): JoinCircleDraft {
    if (this.visibility === visibility) return this;
    return new JoinCircleDraft(
      visibility,
      this.cadence,
      this.payoutAmount,
      null,
      null,
      this.payoutMethod,
    );
  }

  /** Empieza desde un recomendado: ese monto y, para pedir sus slots, ese círculo. */
  static forTarget(amount: Money, target: JoinTarget): JoinCircleDraft {
    /*
     * Siempre pública: un recomendado llega del pool, y una junta privada no se recomienda ni se
     * empareja (COPAYNI-164). Si alguna vez se recomendara una privada a su invitado, el que
     * decide sería el enlace, no esta pantalla.
     */
    return new JoinCircleDraft(
      'public',
      target.cadence ?? 'monthly',
      amount,
      null,
      null,
      null,
      target,
    );
  }

  /**
   * Repetir la misma frecuencia no cambia nada; otra descarta la cuota y el turno (y suelta el
   * recomendado), porque las combinaciones ofrecibles y las fechas se recalculan (COPAYNI-116).
   * El monto se conserva: la cesta elegida no depende de la frecuencia.
   */
  withCadence(cadence: Cadence): JoinCircleDraft {
    if (this.cadence === cadence) return this;
    return new JoinCircleDraft(
      this.visibility,
      cadence,
      this.payoutAmount,
      null,
      null,
      this.payoutMethod,
    );
  }

  /** Repetir el mismo monto conserva la cuota y el turno; otro monto los descarta. */
  withPayoutAmount(amount: Money): JoinCircleDraft {
    if (this.payoutAmount?.equals(amount)) return this;
    return new JoinCircleDraft(
      this.visibility,
      this.cadence,
      amount,
      null,
      null,
      this.payoutMethod,
    );
  }

  /** El círculo cuyos slots se piden: el recomendado, si la duración elegida es la suya. */
  slotsCircleId(): string | null {
    // Una privada no se empareja: nunca se piden los turnos de una junta que ya existe.
    if (this.visibility === 'private') return null;
    return this.target && this.installment?.months === this.target.months
      ? this.target.circleId
      : null;
  }

  withInstallment(option: InstallmentOption): JoinCircleDraft {
    if (!this.payoutAmount) {
      throw new IncompleteJoinDraftError('Choose the payout amount before the installment');
    }
    const keepsSlot = this.installment?.sameAs(option) ?? false;
    return new JoinCircleDraft(
      this.visibility,
      this.cadence,
      this.payoutAmount,
      option,
      keepsSlot ? this.slot : null,
      this.payoutMethod,
      this.target,
    );
  }

  withSlot(slot: Slot): JoinCircleDraft {
    if (!this.payoutAmount || !this.installment) {
      throw new IncompleteJoinDraftError('Choose the payout and the installment before the slot');
    }
    return new JoinCircleDraft(
      this.visibility,
      this.cadence,
      this.payoutAmount,
      this.installment,
      slot,
      this.payoutMethod,
      this.target,
    );
  }

  withPayoutMethod(type: PayoutMethodType): JoinCircleDraft {
    if (!this.payoutAmount || !this.installment || !this.slot) {
      throw new IncompleteJoinDraftError('Choose the slot before the payout method');
    }
    return new JoinCircleDraft(
      this.visibility,
      this.cadence,
      this.payoutAmount,
      this.installment,
      this.slot,
      type,
      this.target,
    );
  }

  /** Los cuatro pasos están elegidos: se puede confirmar la unión (COPAYNI-31). */
  isComplete(): boolean {
    return (
      this.payoutAmount !== null &&
      this.installment !== null &&
      this.slot !== null &&
      this.payoutMethod !== null
    );
  }

  /**
   * Lo que se envía al unirse. El método de cobro no va: el backend usa el que tiene guardado
   * (COPAYNI-37), que el paso 4 ya guardó.
   */
  joinRequest(): JoinDraftRequest {
    if (!this.isComplete()) {
      throw new IncompleteJoinDraftError('Complete the four steps before joining');
    }
    const privateCircle = this.visibility === 'private';
    return {
      /*
       * Una privada abre junta nueva siempre: `slotsCircleId()` no manda un círculo cuando se
       * pide privada, así que el turno elegido es de una junta que todavía no existe.
       */
      circleId: privateCircle ? null : this.slot!.circleId,
      payout: this.payoutAmount!,
      months: this.installment!.turns,
      position: this.slot!.position,
      cadence: this.cadence,
      ...(privateCircle ? { intent: 'originate' as const, visibility: 'private' as const } : {}),
    };
  }
}

/** Dos borradores con la misma huella piden la misma unión: comparten la clave de idempotencia. */
export function joinRequestFingerprint(request: JoinDraftRequest): string {
  const { circleId, payout, months, position, cadence, visibility } = request;
  // La cadencia entra en la huella: el mismo monto y turno en otra frecuencia es otra unión.
  // Y la visibilidad también: la misma cesta en una junta privada es otra junta, y reusar la
  // clave devolvería la unión pública ya hecha en lugar de abrir la privada que se pidió.
  return [
    circleId ?? 'new',
    payout.currency,
    payout.amount,
    months,
    position,
    cadence ?? 'monthly',
    visibility ?? 'public',
  ].join('|');
}
