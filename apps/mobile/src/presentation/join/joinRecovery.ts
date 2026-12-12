import type { TFunction } from 'i18next';

import {
  MemberBlockedError,
  MonthlyLimitExceededError,
  NationalIdRequiredError,
  PayoutMethodLimitExceededError,
  PayoutMethodRequiredError,
  TermsOutdatedError,
} from '@/domain/circles/JoinedCircle';
import {
  SlotNoLongerAvailableError,
  SlotNotAllowedError,
} from '@/domain/circles/value-objects/Slot';
import type { Money } from '@/domain/shared/value-objects/Money';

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
