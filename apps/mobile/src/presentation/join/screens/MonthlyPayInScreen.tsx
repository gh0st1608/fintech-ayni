import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import ROCKET from '@assets/images/shared/rocket.png';
import { offersCadenceChoice } from '@/domain/circles/JoinConfig';
import type {
  InstallmentAlternative,
  InstallmentOption,
} from '@/domain/circles/value-objects/InstallmentOption';
import type { Money } from '@/domain/shared/value-objects/Money';
import { useFormatMoney } from '@/presentation/formatters/formatMoney';
import { errorMessage } from '@/presentation/i18n/errorMessageKey';
import { AppText } from '@/presentation/shared/components/AppText';
import { Button } from '@/presentation/shared/components/Button';
import { InfoBanner } from '@/presentation/shared/components/InfoBanner';
import { Chevron } from '@/presentation/shared/components/Chevron';
import { Screen } from '@/presentation/shared/components/Screen';
import { Stepper } from '@/presentation/shared/components/Stepper';
import { colors, MIN_TOUCH_TARGET, radius, spacing } from '@/presentation/theme/tokens';

import { JoinSummary, type JoinSummaryRow } from '../components/JoinSummary';
import { useInstallmentOptions } from '../hooks/useInstallmentOptions';
import { useJoinConfig } from '../hooks/useJoinConfig';
import { type JoinDiscarded, useJoinFlow } from '../JoinFlowProvider';
import { JOIN_FLOW_STEPS } from './PayoutAmountScreen';

/** Qué texto explica el recálculo, según el paso que cambió. */
const DISCARD_MESSAGE = {
  visibility: 'join.monthlyPayIn.visibilityChanged',
  cadence: 'join.monthlyPayIn.cadenceChanged',
  amount: 'join.monthlyPayIn.amountChanged',
} as const satisfies Record<NonNullable<JoinDiscarded>, string>;

interface MonthlyPayInScreenProps {
  /** Vuelve al paso 1; el borrador conserva el monto elegido. */
  onEdit: () => void;
  /** Vuelve al paso de frecuencia (COPAYNI-116); ausente si no hay frecuencia que elegir. */
  onEditCadence?: () => void;
  /** Se llama con la cuota ya guardada en el borrador; la ruta navega al paso 3. */
  onNext: () => void;
}

/** Paso 2 de 4 (Figma 55:9334): combinaciones cuota × meses calculadas por el backend. */
export function MonthlyPayInScreen({ onEdit, onEditCadence, onNext }: MonthlyPayInScreenProps) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const { draft, setInstallment } = useJoinFlow();
  const config = useJoinConfig();
  const payout = draft.payoutAmount;
  // Las combinaciones dependen de la frecuencia: cambiarla las recalcula (COPAYNI-116).
  const options = useInstallmentOptions(payout, draft.cadence);

  /*
   * "Únete a esta junta" ya trae la duración de la junta, así que no se vuelve a preguntar
   * (COPAYNI-128). Se toma la opción que devuelve el servidor, y no una armada aquí, para no
   * saltarse su límite mensual: si esa duración ya no cabe, se elige como siempre. Al volver
   * atrás la cuota ya está en el borrador, así que la lista se muestra y no se repite el salto.
   */
  const { target } = draft;
  const fixedByTarget =
    target !== null && draft.installment === null
      ? options.data?.options.find(
          (option) => option.turns === target.months && option.withinMonthlyLimit,
        )
      : undefined;
  useEffect(() => {
    if (!fixedByTarget) return;
    setInstallment(fixedByTarget);
    onNext();
  }, [fixedByTarget, setInstallment, onNext]);

  let body: React.ReactNode;
  if (!payout) {
    // Solo pasa si se entra sin el paso 1 (p. ej. un deep link).
    body = (
      <View style={styles.center}>
        <AppText accessibilityRole="alert" style={styles.centerText}>
          {t('join.monthlyPayIn.missingPayout')}
        </AppText>
        <Button label={t('join.monthlyPayIn.choosePayout')} variant="secondary" onPress={onEdit} />
      </View>
    );
  } else if (options.isPending || fixedByTarget) {
    body = <ActivityIndicator accessibilityLabel={t('common.loading')} style={styles.center} />;
  } else if (options.isError) {
    body = (
      <View style={styles.center}>
        <AppText accessibilityRole="alert" style={styles.centerText}>
          {errorMessage(t, options.error)}
        </AppText>
        <Button label={t('common.retry')} variant="secondary" onPress={() => options.refetch()} />
      </View>
    );
  } else {
    body = (
      <InstallmentPicker
        payout={payout}
        options={options.data.options}
        alternatives={options.data.alternatives}
        onEdit={onEdit}
        onNext={onNext}
      />
    );
  }

  // Lo elegido hasta aquí, en el orden de los pasos. La frecuencia solo si hay más de una: con
  // una sola el resumen es el de hoy, un renglón con el monto (COPAYNI-116).
  const summaryRows: JoinSummaryRow[] = [];
  if (config.data && offersCadenceChoice(config.data) && onEditCadence) {
    summaryRows.push({
      label: t('join.frequency.summaryLabel'),
      value: t(`circles.cadences.${draft.cadence}.turn`),
      editLabel: t('join.frequency.editA11y'),
      onEdit: onEditCadence,
    });
  }
  if (payout) {
    summaryRows.push({
      label: t('join.monthlyPayIn.summaryLabel'),
      value: formatMoney(payout, { trimZeroDecimals: true }),
      editLabel: t('join.monthlyPayIn.editA11y'),
      onEdit,
    });
  }

  return (
    <Screen edges={['bottom']}>
      <Stepper
        current={2}
        total={JOIN_FLOW_STEPS}
        accessibilityLabel={t('join.step', { current: 2, total: JOIN_FLOW_STEPS })}
      />
      {summaryRows.length > 0 && <JoinSummary rows={summaryRows} />}
      {body}
    </Screen>
  );
}

function InstallmentPicker({
  payout,
  options,
  alternatives,
  onEdit,
  onNext,
}: {
  payout: Money;
  options: InstallmentOption[];
  alternatives: InstallmentAlternative[];
  onEdit: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const { draft, discarded, clearDiscarded, setInstallment } = useJoinFlow();
  const previous = draft.installment;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <AppText variant="highlight" weight="semibold" accessibilityRole="header">
        {t('join.monthlyPayIn.question', {
          per: t(`circles.cadences.${draft.cadence}.per`),
        })}
      </AppText>
      {/*
        Cambiar con quién se ahorra, la frecuencia o el monto recalcula las combinaciones y
        descarta el turno: se dice cuál de los tres cambió, en lugar de que la lista cambie sin
        explicación (COPAYNI-116, COPAYNI-161).
      */}
      {discarded !== null && (
        <View style={styles.notice} testID="installment-recalculated">
          <AppText accessibilityRole="alert" variant="caption">
            {t(DISCARD_MESSAGE[discarded])}
          </AppText>
          <Button
            label={t('join.monthlyPayIn.dismiss')}
            variant="secondary"
            onPress={clearDiscarded}
          />
        </View>
      )}
      {options.length === 0 ? (
        <NoCombinations payout={payout} alternatives={alternatives} onEdit={onEdit} />
      ) : (
        <View style={styles.options} accessibilityLabel={t('join.monthlyPayIn.optionsLabel')}>
          {options.map((option) => {
            const amount = formatMoney(option.installment, { trimZeroDecimals: true });
            const per = t(`circles.cadences.${option.cadence}.per`);
            const turns = t('join.monthlyPayIn.optionTurns', {
              turns: t(`circles.cadences.${option.cadence}.turns`, { count: option.turns }),
            });
            // La duración la calcula el servidor: la app no cuenta meses (COPAYNI-116).
            const duration = t('join.monthlyPayIn.duration', { days: option.approximateDays });
            // Al volver del paso 3 se marca la cuota del borrador.
            const selected = previous !== null && option.sameAs(previous);
            return (
              <Pressable
                key={option.turns}
                accessibilityRole="button"
                accessibilityLabel={[
                  `${t('join.monthlyPayIn.option', { amount, per })}, ${turns}, ${duration}`,
                  option.withinMonthlyLimit ? null : t('join.monthlyPayIn.exceedsLimit'),
                ]
                  .filter(Boolean)
                  .join('. ')}
                accessibilityState={{ selected, disabled: !option.withinMonthlyLimit }}
                disabled={!option.withinMonthlyLimit}
                onPress={() => {
                  clearDiscarded();
                  setInstallment(option);
                  onNext();
                }}
                style={({ pressed }) => [
                  styles.option,
                  selected && styles.optionSelected,
                  !option.withinMonthlyLimit && styles.optionDisabled,
                  pressed && styles.pressed,
                ]}
                testID={`installment-option-${option.turns}`}
              >
                <View style={styles.optionText}>
                  <AppText color={colors.neutral600} variant="caption">
                    <AppText weight="semibold" color={colors.primary}>
                      {amount}
                    </AppText>
                    {` ${per}`}
                  </AppText>
                  <AppText variant="footnote" color={colors.neutral600}>
                    {duration}
                  </AppText>
                  {!option.withinMonthlyLimit && (
                    <AppText variant="footnote" color={colors.neutral600}>
                      {t('join.monthlyPayIn.exceedsLimit')}
                    </AppText>
                  )}
                </View>
                <AppText variant="caption" weight="semibold">
                  {turns}
                </AppText>
                <Chevron />
              </Pressable>
            );
          })}
        </View>
      )}
      {/* Las duraciones son las que se ofrecen hoy, no las únicas construibles (COPAYNI-161). */}
      {options.length > 0 && (
        <AppText variant="footnote" color={colors.neutral600}>
          {t('join.monthlyPayIn.offeredToday')}
        </AppText>
      )}
      <InfoBanner message={t('join.monthlyPayIn.info')} illustration={ROCKET} />
    </ScrollView>
  );
}

/**
 * Ninguna de las duraciones que se ofrecen reparte ese monto en cuotas exactas (COPAYNI-125).
 *
 * No se deja una lista vacía sin motivo, y tampoco se presenta como un límite del sistema: las
 * duraciones ofrecidas son una decisión de producto, no lo único que la junta sabe construir
 * (COPAYNI-161). Por eso se dicen los montos cercanos que sí tienen duraciones —los calcula el
 * backend— y tocar uno lo aplica sin volver al slider.
 */
function NoCombinations({
  payout,
  alternatives,
  onEdit,
}: {
  payout: Money;
  alternatives: InstallmentAlternative[];
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const { draft, setPayoutAmount } = useJoinFlow();
  const amount = formatMoney(payout, { trimZeroDecimals: true });

  return (
    <View style={styles.center}>
      <AppText weight="semibold" accessibilityRole="header" style={styles.centerText}>
        {t('join.monthlyPayIn.emptyTitle')}
      </AppText>
      <AppText accessibilityRole="alert" style={styles.centerText}>
        {alternatives.length > 0
          ? t('join.monthlyPayIn.emptyWithOffers', { amount })
          : t('join.monthlyPayIn.emptyBody', { amount })}
      </AppText>
      {alternatives.map((alternative) => {
        // La de menos turnos, que es la primera: el resto se ve al cotizar ese monto.
        const [first] = alternative.options;
        if (!first) return null;
        return (
          <Button
            key={alternative.payout.amount}
            label={t('join.monthlyPayIn.suggestion', {
              amount: formatMoney(alternative.payout, { trimZeroDecimals: true }),
              turns: t(`circles.cadences.${draft.cadence}.turns`, { count: first.turns }),
              installment: formatMoney(first.installment, { trimZeroDecimals: true }),
            })}
            variant="secondary"
            onPress={() => setPayoutAmount(alternative.payout)}
            testID={`installment-alternative-${alternative.payout.amount}`}
          />
        );
      })}
      <Button label={t('join.monthlyPayIn.changeAmount')} variant="secondary" onPress={onEdit} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  centerText: { textAlign: 'center' },
  content: { gap: spacing.l, paddingVertical: spacing.l },
  options: { gap: spacing.sm },
  notice: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.primary100,
  },
  option: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.m,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.secondary300,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.surface },
  optionDisabled: { opacity: 0.5 },
  optionText: { flex: 1, gap: spacing.xxs },
  pressed: { opacity: 0.85 },
});
