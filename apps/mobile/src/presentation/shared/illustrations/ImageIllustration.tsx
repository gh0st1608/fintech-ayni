import { Image, StyleSheet, type ImageSourcePropType } from 'react-native';

import { ILLUSTRATION_SIZE, type IllustrationProps } from './IllustrationCanvas';

/**
 * Las ilustraciones en PNG que la app heredó del Figma viejo y que D16-1 todavía no sustituye
 * —«no hay tarjetas guardadas», el cohete de los avisos—. Existe para que `EmptyState` tenga un
 * solo contrato: cuando D16 cubra estos casos, este componente y sus PNG desaparecen juntos.
 */
export function ImageIllustration({
  source,
  size = ILLUSTRATION_SIZE,
}: IllustrationProps & { source: ImageSourcePropType }) {
  return (
    <Image
      source={source}
      style={[styles.image, { width: size, height: size }]}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

const styles = StyleSheet.create({ image: { alignSelf: 'center' } });
