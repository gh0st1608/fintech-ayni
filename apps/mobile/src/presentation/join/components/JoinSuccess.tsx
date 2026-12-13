import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { firstInstallmentOf, type JoinedCircle } from '@/domain/circles/JoinedCircle';
import { useFormatDate } from '@/presentation/formatters/formatDate';
import { useFormatMoney } from '@/presentation/formatters/formatMoney';
import { AppText } from '@/presentation/shared/components/AppText';
import { Button } from '@/presentation/shared/components/Button';
import { colors, spacing } from '@/presentation/theme/tokens';

/** Primer día del mes `YYYY-MM`, para formatearlo con el idioma activo. */
function periodDate(period: string): Date {
  const [year, month] = period.split('-').map(Number);
  return new Date(year!, month! - 1, 1);
}

/**
 * La unión ya está hecha: lo que recibe, cuándo, su primera cuota y que falta firmar.
 *
 * Vive aparte de la pantalla de confirmación porque hay **dos** puertas a la misma unión (la de
 * siempre y aceptar una invitación, COPAYNI-162) y el momento de después es el mismo: unirse
 * reserva el turno, pero sin la firma del contrato y del pagaré no queda firme (COPAYNI-89). Con
 * dos copias, una de las dos se quedaría sin decir que falta firmar.
 */
export function JoinSuccess({
  circle,
  onDone,
  onSign,
}: {
  circle: JoinedCircle;
  onDone: () => void;
  onSign: () => void;
}) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const formatDate = useFormatDate();
  const first = firstInstallmentOf(circle);

  return (
    <>
      <View style={[styles.center, styles.content]} testID="join-success">
        <AppText
          variant="highlight"
          weight="semibold"
          accessibilityRole="header"
          style={styles.centerText}
        >
          {t('join.confirm.success.title')}
        </AppText>
        <AppText style={styles.centerText}>
          {t('join.confirm.success.payout', {
            amount: formatMoney(circle.netPayout, { trimZeroDecimals: true }),
            month: formatDate(periodDate(circle.payoutPeriod), 'monthYear'),
            position: circle.position,
            months: circle.months,
          })}
        </AppText>
        {first && (
          <AppText color={colors.textSecondary} style={styles.centerText}>
            {t('join.confirm.success.firstInstallment', {
              amount: formatMoney(first.amount, { trimZeroDecimals: true }),
              month: formatDate(periodDate(first.period), 'monthYear'),
            })}
          </AppText>
        )}
        {circle.catchUp.amount > 0 && (
          <AppText color={colors.textSecondary} style={styles.centerText}>
            {t('join.confirm.success.catchUp', {
              amount: formatMoney(circle.catchUp, { trimZeroDecimals: true }),
              month: formatDate(periodDate(circle.payoutPeriod), 'monthYear'),
            })}
          </AppText>
        )}
        <AppText weight="semibold" style={styles.centerText} testID="join-pending-signature">
          {t('join.confirm.success.pendingSignature')}
        </AppText>
      </View>
      <View style={styles.actions}>
        <Button label={t('join.confirm.success.sign')} onPress={onSign} />
        <Button
          label={t('join.confirm.success.viewCircles')}
          variant="secondary"
          onPress={onDone}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  centerText: { textAlign: 'center' },
  content: { gap: spacing.l, paddingVertical: spacing.l },
});
