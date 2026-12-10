import { Path } from 'react-native-svg';

import { colors } from '@/presentation/theme/tokens';

import { IllustrationCanvas, type IllustrationProps } from './IllustrationCanvas';

/** Racha de pagos al día: la llama, el único sitio donde `streak` manda en el dibujo (D16-1). */
export function StreakIllustration({ size }: IllustrationProps) {
  return (
    <IllustrationCanvas size={size}>
      <Path
        d="M80 28A46 46 0 0 1 112 88A32 32 0 1 1 48 88A70 70 0 0 1 80 28Z"
        fill={colors.streak}
      />
      <Path
        d="M80 66A24 24 0 0 1 95 96A16 16 0 1 1 65 96A34 34 0 0 1 80 66Z"
        fill={colors.surface}
      />
    </IllustrationCanvas>
  );
}
