import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';

import { CIRCLE_VISIBILITIES } from '@/domain/circles/value-objects/CircleVisibility';
import { AppText } from '@/presentation/shared/components/AppText';
import { Button } from '@/presentation/shared/components/Button';
import { RadioCard, RadioGroup } from '@/presentation/shared/components/RadioCard';
import { Screen } from '@/presentation/shared/components/Screen';
import { colors, spacing } from '@/presentation/theme/tokens';

import { useJoinFlow } from '../JoinFlowProvider';

interface WhoScreenProps {
  /** Se llama con la elección ya guardada en el borrador; la ruta navega al paso siguiente. */
  onNext: () => void;
}

/**
 * «¿Con quién quieres ahorrar?» (D17, maqueta 3a; COPAYNI-161).
 *
 * La elección **no se llama** «pública o privada». Esas son las palabras del dominio y de la API;
 * las de la persona son «con quién», y decirlo así hace visible la consecuencia que «privada»
 * deja implícita: a una privada nadie se empareja, y no arranca hasta que los suyos acepten.
 *
 * Va al principio, antes de la frecuencia, porque cambia lo de abajo: una privada no se empareja
 * con ninguna junta existente y su regla de confianza es la relajada (COPAYNI-168), así que los
 * turnos ofrecidos son otros. Ponerla al final obligaría a recalcular el borrador entero.
 *
 * No va numerada en el stepper, igual que la frecuencia y el servicio: el flujo numerado son los
 * cuatro pasos que cotizan la unión, y esto es una elección previa a ellos.
 */
export function WhoScreen({ onNext }: WhoScreenProps) {
  const { t } = useTranslation();
  const { draft, setVisibility } = useJoinFlow();

  return (
    <Screen edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <AppText variant="highlight" weight="semibold" accessibilityRole="header">
            {t('join.who.question')}
          </AppText>
          <AppText variant="caption" color={colors.neutral600}>
            {t('join.who.hint')}
          </AppText>
        </View>
        <RadioGroup label={t('join.who.optionsLabel')}>
          {CIRCLE_VISIBILITIES.map((visibility) => (
            <RadioCard
              key={visibility}
              title={t(`join.who.${visibility}.title`)}
              description={t(`join.who.${visibility}.description`)}
              // Solo la privada lleva etiqueta: es la que no existía.
              badge={visibility === 'private' ? t('join.who.private.badge') : undefined}
              selected={draft.visibility === visibility}
              onSelect={() => setVisibility(visibility)}
              testID={`join-who-${visibility}`}
            />
          ))}
        </RadioGroup>
        {/* Lo que no cambia, que es casi todo: se dice para que «privada» no suene a otro producto. */}
        <AppText variant="footnote" color={colors.neutral600}>
          {t('join.who.same')}
        </AppText>
      </ScrollView>
      <Button label={t('join.who.next')} onPress={onNext} testID="join-who-next" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.l, paddingVertical: spacing.l },
  header: { gap: spacing.xs },
});
