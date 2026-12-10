import { Circle, Path, Rect } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/**
 * El programa de ahorro: tres aportes que crecen y el premio encima. Acompaña a
 * {@link CircleIllustration} en «Elige un servicio» (D16-1, COPAYNI-87).
 */
export function SavingIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size} tone="success">
      <Rect x={34} y={94} width={24} height={34} rx={8} fill={colors.primary300} />
      <Rect x={68} y={74} width={24} height={54} rx={8} fill={colors.primary} />
      <Rect x={102} y={54} width={24} height={74} rx={8} fill={colors.success} />
      <Path
        d="M40 58l30-10 30-14"
        fill="none"
        stroke={colors.success}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle
        cx={104}
        cy={32}
        r={13}
        fill={colors.surface}
        stroke={colors.success}
        strokeWidth={4}
      />
      <Path
        d="M100 36l8-8M101 29v.01M107 35v.01"
        stroke={colors.success}
        strokeWidth={3}
        strokeLinecap="round"
      />
    </IllustrationCanvas>
  );
}
