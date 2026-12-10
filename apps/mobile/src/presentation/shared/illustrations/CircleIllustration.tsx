import { Circle, Path } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/** Los seis puestos de la rueda, en el orden en que cobran. */
const SEATS = [
  { cx: 80, cy: 26 },
  { cx: 126.8, cy: 53 },
  { cx: 126.8, cy: 107 },
  { cx: 80, cy: 134 },
  { cx: 33.2, cy: 107 },
  { cx: 33.2, cy: 53 },
];

/**
 * Una junta: seis puestos en círculo, el tuyo destacado en `streak`, el pozo al centro y la línea
 * punteada que gira. Abre «Elige un servicio» (D16-1, COPAYNI-87).
 */
export function CircleIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size}>
      <Path
        d="M80 26a54 54 0 1 1-38.2 15.8"
        fill="none"
        stroke={colors.primary}
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={[4, 12]}
      />
      {SEATS.map((seat, index) => (
        <Circle
          key={`${seat.cx}-${seat.cy}`}
          cx={seat.cx}
          cy={seat.cy}
          r={11}
          fill={index === 0 ? colors.streak : colors.primary}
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
        d="M74 70h10a6 6 0 0 1 0 12h-8m-2 8v-8m0 0h12"
        fill="none"
        stroke={colors.primary}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </IllustrationCanvas>
  );
}
