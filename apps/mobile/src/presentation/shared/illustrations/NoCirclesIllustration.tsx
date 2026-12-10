import { Circle, Path } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/** Los seis puestos, vacíos: la misma rueda de {@link CircleIllustration} sin nadie dentro. */
const SEATS = [
  { cx: 80, cy: 26 },
  { cx: 126.8, cy: 53 },
  { cx: 126.8, cy: 107 },
  { cx: 80, cy: 134 },
  { cx: 33.2, cy: 107 },
  { cx: 33.2, cy: 53 },
];

/**
 * Todavía no estás en ninguna junta. Dice «aquí cabe algo» en lugar de «no hay nada»: los puestos
 * están dibujados pero sin ocupar, y el centro invita a entrar (D16-1, estados vacíos de D10).
 */
export function NoCirclesIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size}>
      <Circle
        cx={80}
        cy={80}
        r={54}
        fill="none"
        stroke={colors.primary300}
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={[4, 12]}
      />
      {SEATS.map((seat) => (
        <Circle
          key={`${seat.cx}-${seat.cy}`}
          cx={seat.cx}
          cy={seat.cy}
          r={11}
          fill={colors.surface}
          stroke={colors.primary300}
          strokeWidth={4}
        />
      ))}
      <Circle
        cx={80}
        cy={80}
        r={28}
        fill={colors.surface}
        stroke={colors.primary}
        strokeWidth={4}
      />
      <Path
        d="M80 68v24M68 80h24"
        fill="none"
        stroke={colors.primary}
        strokeWidth={4}
        strokeLinecap="round"
      />
    </IllustrationCanvas>
  );
}
