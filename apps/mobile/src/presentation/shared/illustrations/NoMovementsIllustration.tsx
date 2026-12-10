import { Circle, Rect } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/**
 * Todavía no hay movimientos. Una lista con su primera fila dibujada y la segunda apenas
 * insinuada: se lee como «aquí van a aparecer», no como un documento (D16-1, D10).
 */
export function NoMovementsIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size}>
      <Rect
        x={36}
        y={42}
        width={88}
        height={76}
        rx={14}
        fill={colors.surface}
        stroke={colors.primary300}
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={[4, 12]}
      />
      <Circle cx={58} cy={66} r={7} fill={colors.primary300} />
      <Rect x={72} y={63} width={34} height={6} rx={3} fill={colors.primary300} />
      <Circle cx={58} cy={90} r={7} fill={colors.primary100} />
      <Rect x={72} y={87} width={22} height={6} rx={3} fill={colors.primary100} />
    </IllustrationCanvas>
  );
}
