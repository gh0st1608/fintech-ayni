import { Circle, Path, Rect } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/** Documento aprobado: la hoja con su sello de verificación (D16-1, Mis documentos). */
export function DocumentIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size}>
      <Rect
        x={44}
        y={32}
        width={68}
        height={88}
        rx={12}
        fill={colors.surface}
        stroke={colors.primary}
        strokeWidth={4}
      />
      <Rect x={58} y={54} width={40} height={6} rx={3} fill={colors.primary300} />
      <Rect x={58} y={70} width={40} height={6} rx={3} fill={colors.primary300} />
      <Rect x={58} y={86} width={24} height={6} rx={3} fill={colors.primary300} />
      <Circle cx={110} cy={108} r={18} fill={colors.success} />
      <Path
        d="M102 108l6 6 11-11"
        fill="none"
        stroke={colors.surface}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </IllustrationCanvas>
  );
}
