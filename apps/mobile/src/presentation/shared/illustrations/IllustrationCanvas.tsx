import type { ReactNode } from 'react';
import Svg, { Circle } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

/** Lado del lienzo cuadrado del sistema de ilustración (D16 §1). */
export const ILLUSTRATION_SIZE = 160;

export interface IllustrationProps {
  /** Lado en puntos. Por debajo de 96 el dibujo deja de leerse: son ilustraciones, no iconos. */
  size?: number;
}

/**
 * El lienzo común de las ocho piezas de D16-1: 160×160 y un círculo suave de radio 66 que ancla
 * la figura. El tono del círculo es lo único que cambia entre ellas.
 *
 * Son decorativas por definición —D16 prohíbe texto dentro del dibujo, porque el texto va en la
 * pantalla, donde se traduce—, así que se ocultan a los lectores de pantalla desde aquí y quien
 * las usa no tiene que acordarse.
 */
export function IllustrationCanvas({
  size = ILLUSTRATION_SIZE,
  tone = 'primary',
  children,
}: IllustrationProps & { tone?: 'primary' | 'success'; children: ReactNode }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${ILLUSTRATION_SIZE} ${ILLUSTRATION_SIZE}`}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Circle
        cx={80}
        cy={80}
        r={66}
        fill={tone === 'success' ? colors.success100 : colors.primary100}
      />
      {children}
    </Svg>
  );
}
