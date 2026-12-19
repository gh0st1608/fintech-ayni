import { StyleSheet, View } from 'react-native';

import { colors, radius, spacing } from '@/presentation/theme/tokens';

import { AppText } from './AppText';

type Tone = 'primary' | 'success' | 'subtle' | 'successSubtle';

const TONES: Record<Tone, { background: string; text: string }> = {
  primary: { background: colors.primary, text: colors.onPrimary },
  // A1 · el verde de marca es demasiado claro para llevar texto blanco encima: 2,73:1. UX
  // eligió el verde profundo que la paleta ya tenía, que sube el par a 6,41:1 sin añadir un
  // color nuevo. El nombre dice «tinta sobre success100» y aquí hace de fondo: es el mismo hex.
  success: { background: colors.onSuccess100, text: colors.onPrimary },
  subtle: { background: colors.primary100, text: colors.onPrimary100 },
  successSubtle: { background: colors.success100, text: colors.onSuccess100 },
};

interface BadgeProps {
  label: string;
  tone?: Tone;
}

/**
 * Etiqueta corta del Figma: "No Charge" (primary), "New" (success), "Joined" (subtle) y
 * "Leído" de la firma de documentos (successSubtle).
 */
export function Badge({ label, tone = 'primary' }: BadgeProps) {
  const { background, text } = TONES[tone];
  return (
    <View style={[styles.badge, { backgroundColor: background }]}>
      <AppText variant="footnote" weight="semibold" color={text}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderRadius: radius.s,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxs,
  },
});
