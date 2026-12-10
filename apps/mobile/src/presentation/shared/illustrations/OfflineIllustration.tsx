import { Circle, Path } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/**
 * Sin conexión: las ondas tachadas. La diagonal se dibuja dos veces —ancha en blanco y encima
 * fina en `primary`— para que corte las ondas sin ensuciarlas (D16-1, D10).
 */
export function OfflineIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size}>
      <Path
        d="M34 60a66 66 0 0 1 92 0"
        fill="none"
        stroke={colors.primary300}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <Path
        d="M48 76a46 46 0 0 1 64 0"
        fill="none"
        stroke={colors.primary300}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <Path
        d="M62 92a26 26 0 0 1 36 0"
        fill="none"
        stroke={colors.primary300}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <Circle cx={80} cy={112} r={8} fill={colors.primary300} />
      <Path
        d="M46 46l68 68"
        fill="none"
        stroke={colors.surface}
        strokeWidth={12}
        strokeLinecap="round"
      />
      <Path
        d="M46 46l68 68"
        fill="none"
        stroke={colors.primary}
        strokeWidth={4}
        strokeLinecap="round"
      />
    </IllustrationCanvas>
  );
}
