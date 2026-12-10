import { Circle, Path } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/** Recibes tu pozo: la moneda cae dentro del recipiente abierto (D16-1). */
export function PayoutIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size} tone="success">
      <Circle
        cx={80}
        cy={42}
        r={16}
        fill={colors.surface}
        stroke={colors.success}
        strokeWidth={4}
      />
      <Path
        d="M80 64v22"
        fill="none"
        stroke={colors.success}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <Path
        d="M70 76l10 10 10-10"
        fill="none"
        stroke={colors.success}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M42 94v20a12 12 0 0 0 12 12h52a12 12 0 0 0 12-12V94"
        fill="none"
        stroke={colors.primary}
        strokeWidth={4}
        strokeLinecap="round"
      />
    </IllustrationCanvas>
  );
}
