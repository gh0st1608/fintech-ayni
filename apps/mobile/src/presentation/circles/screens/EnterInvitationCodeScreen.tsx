import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';

import { INVITATION_CODE_LENGTH, parseInvitationCode } from '@/domain/circles/CircleInvitation';
import { AppText } from '@/presentation/shared/components/AppText';
import { Button } from '@/presentation/shared/components/Button';
import { Screen } from '@/presentation/shared/components/Screen';
import { TextField } from '@/presentation/shared/components/TextField';
import { colors, spacing } from '@/presentation/theme/tokens';

/**
 * Teclear el código de una invitación (COPAYNI-162).
 *
 * Es el camino que funciona hoy, y no un apaño: los enlaces universales son infraestructura que
 * todavía no existe (COPAYNI-12, sin `associatedDomains` ni `assetlinks.json`), y en una familia
 * el código se dicta por teléfono de todos modos. El alfabeto está hecho para eso: sin ceros ni
 * las letras que se confunden al dictarlas.
 */
export function EnterInvitationCodeScreen({ onFound }: { onFound: (code: string) => void }) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState('');
  const [invalid, setInvalid] = useState(false);

  const submit = () => {
    try {
      onFound(parseInvitationCode(raw));
    } catch {
      // No se corrige una letra que no está en el alfabeto: adivinarla podría llevar a otra junta.
      setInvalid(true);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content} testID="invitation-code">
        <TextField
          label={t('circles.invitation.enter.label')}
          placeholder={t('circles.invitation.enter.placeholder')}
          value={raw}
          onChangeText={(value) => {
            setRaw(value.toUpperCase());
            setInvalid(false);
          }}
          onSubmitEditing={submit}
          error={invalid ? t('circles.invitation.enter.invalid') : undefined}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          // Un par de caracteres de margen: se pega con espacios o con guiones y se normaliza.
          maxLength={INVITATION_CODE_LENGTH + 4}
          returnKeyType="go"
          testID="invitation-code-input"
        />
        <AppText variant="footnote" color={colors.neutral600}>
          {t('circles.invitation.enter.help')}
        </AppText>
      </ScrollView>
      <View style={styles.actions}>
        <Button
          label={t('circles.invitation.enter.action')}
          disabled={raw.trim().length === 0}
          onPress={submit}
          testID="invitation-code-submit"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
  content: { gap: spacing.m, paddingVertical: spacing.l },
});
