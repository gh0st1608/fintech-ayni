import type { TFunction } from 'i18next';

import {
  MemberBlockedError,
  MonthlyLimitExceededError,
  NationalIdRequiredError,
  OpenCircleLimitError,
  OriginateNotAllowedError,
  type OriginateRestriction,
  PayoutMethodLimitExceededError,
  PayoutMethodRequiredError,
  TermsOutdatedError,
} from '@/domain/circles/JoinedCircle';
import {
  SlotNoLongerAvailableError,
  SlotNotAllowedError,
} from '@/domain/circles/value-objects/Slot';
import type { Money } from '@/domain/shared/value-objects/Money';

/**
 * El texto de cada motivo y, para los que la admiten, el que incluye la cifra.
 *
 * La tabla decide las dos cosas a la vez porque son la misma: «llevas 4 de 6 cuotas» orienta y se
 * muestra cuando el backend manda los números, mientras que «te expulsaron» no tiene versión con
 * cifra a propósito —ahí el número son las expulsiones, y decirle a alguien que lleva una de
 * cero toleradas no añade nada al motivo—. Con `satisfies`, un motivo nuevo en el dominio deja
 * de compilar hasta que alguien le escriba su texto, en vez de pedir una clave inexistente.
 */
const RESTRICTION_TEXTS = {
  clean_record_required: {
    plain: 'join.confirm.errors.originateNotAllowed.clean_record_required',
  },
  payment_history_required: {
    plain: 'join.confirm.errors.originateNotAllowed.payment_history_required',
    detailed: 'join.confirm.errors.originateNotAllowed.payment_history_requiredDetail',
  },
  completed_circle_required: {
    plain: 'join.confirm.errors.originateNotAllowed.completed_circle_required',
    detailed: 'join.confirm.errors.originateNotAllowed.completed_circle_requiredDetail',
  },
} as const satisfies Record<OriginateRestriction, { plain: string; detailed?: string }>;

/** Las salidas que la pantalla sabe abrir; la que no tenga ruta se omite y solo se explica. */
export interface RecoveryActions {
  onEditSlot?: () => void;
  onEditPayoutMethod?: () => void;
  onVerifyIdentity?: () => void;
  onIncreaseLimit?: () => void;
}

export interface Recovery {
  message: string;
  action?: { label: string; onPress: () => void };
}

/**
 * Cada rechazo de negocio tiene su mensaje y, si la ruta existe, la acción que lo resuelve.
 *
 * Vive aparte de la pantalla de confirmación porque hay **dos** puertas a la misma unión: el flujo
 * de siempre y aceptar una invitación (COPAYNI-162). Los rechazos son los mismos —la invitación no
 * exime ninguna regla del producto— y con dos copias una de las dos se quedaría sin traducir el
 * día que apareciera un rechazo nuevo.
 */
export function recoveryFor(
  t: TFunction,
  money: (amount: Money) => string,
  /** El mes `YYYY-MM` con el nombre del idioma activo. */
  monthName: (period: string) => string,
  error: Error | null,
  actions: RecoveryActions,
): Recovery | null {
  const withAction = (label: string, onPress?: () => void) =>
    onPress ? { label, onPress } : undefined;
  if (error instanceof NationalIdRequiredError) {
    return {
      message: t('join.confirm.errors.nationalIdRequired'),
      action: withAction(t('join.confirm.actions.verifyIdentity'), actions.onVerifyIdentity),
    };
  }
  if (error instanceof MonthlyLimitExceededError) {
    return {
      message:
        error.month && error.excess
          ? t('join.confirm.errors.monthlyLimitExceededDetail', {
              month: monthName(error.month),
              amount: money(error.excess),
            })
          : t('join.confirm.errors.monthlyLimitExceeded'),
      action: withAction(t('join.confirm.actions.increaseLimit'), actions.onIncreaseLimit),
    };
  }
  if (error instanceof PayoutMethodRequiredError) {
    return {
      message: t('join.confirm.errors.payoutMethodRequired'),
      action: withAction(t('join.confirm.actions.choosePayoutMethod'), actions.onEditPayoutMethod),
    };
  }
  if (error instanceof PayoutMethodLimitExceededError) {
    return {
      message: t('join.confirm.errors.payoutMethodLimitExceeded'),
      action: withAction(t('join.confirm.actions.choosePayoutMethod'), actions.onEditPayoutMethod),
    };
  }
  // El pago de la deuda llega con la pasarela (D1): por ahora solo se explica el motivo.
  if (error instanceof MemberBlockedError) {
    return {
      message: error.amountDue
        ? t('join.confirm.errors.memberBlocked', { amount: money(error.amountDue) })
        : t('join.confirm.errors.memberBlockedNoAmount'),
    };
  }
  /*
   * No puede abrir una junta todavía (COPAYNI-154). Sin acción: las dos salidas reales son
   * esperar —dos de los tres motivos se cumplen solos pagando cuotas— y unirse a una junta ya
   * abierta, y listar las juntas abiertas es una pantalla que todavía no existe. Mientras tanto
   * el mensaje dice la cifra exacta que falta, que es lo que evita tener que adivinarla.
   */
  if (error instanceof OriginateNotAllowedError) {
    const { reason, required, current } = error;
    if (reason === null) return { message: t('join.confirm.errors.originateNotAllowed.generic') };
    const texts = RESTRICTION_TEXTS[reason];
    const counted = 'detailed' in texts && required !== null && current !== null;
    return {
      message: counted ? t(texts.detailed, { required, current }) : t(texts.plain),
    };
  }
  // El tope deja de incumplirse solo cuando la junta ya abierta arranca o se llena (COPAYNI-156).
  if (error instanceof OpenCircleLimitError) {
    return {
      message:
        error.current !== null
          ? t('join.confirm.errors.openCircleLimitDetail', { count: error.current })
          : t('join.confirm.errors.openCircleLimit'),
    };
  }
  if (error instanceof TermsOutdatedError) {
    return { message: t('join.confirm.errors.termsOutdated') };
  }
  if (error instanceof SlotNotAllowedError) {
    return {
      message: t('join.confirm.errors.slotNotAllowed'),
      action: withAction(t('join.confirm.actions.chooseSlot'), actions.onEditSlot),
    };
  }
  if (error instanceof SlotNoLongerAvailableError) {
    return {
      message: t('join.confirm.errors.slotNoLongerAvailable'),
      action: withAction(t('join.confirm.actions.chooseSlot'), actions.onEditSlot),
    };
  }
  return null;
}
