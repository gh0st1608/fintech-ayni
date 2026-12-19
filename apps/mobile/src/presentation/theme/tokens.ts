import { Platform, type ViewStyle } from 'react-native';

/**
 * Tokens de diseño extraídos de las variables del Figma
 * (Onboarding 55:10710, Home 55:8637, Payment Eligibility 55:9892, Payout Method 55:9520, Signin 55:10724,
 * Verify OTP 55:10749, Add Card 55:10158).
 */
export const colors = {
  primary: '#3051BB',
  primary100: '#E0E5F7',
  primary300: '#A1B2E7',
  secondary100: '#E7EBEF',
  secondary200: '#DAE1E7',
  secondary300: '#CED7DE',
  neutral100: '#E3E3E3',
  /**
   * **No sirve como texto:** 3,72:1 sobre `surface` y 3,57:1 sobre `background`, por debajo del AA
   * de 4,5:1 (A2). Queda para iconos y bordes, que se miden contra 3:1 y sí cumplen. El texto
   * secundario es `neutral600`, y `contrast.test.ts` comprueba que nadie lo vuelva a usar como tal.
   */
  neutral500: '#898384',
  /** Texto secundario del sistema: 5,15:1 sobre `surface` y 4,93:1 sobre `background`. */
  neutral600: '#726C6C',
  neutral700: '#5A5555',
  borderNormal: '#A1A1AA',
  textSecondary: '#3F3F46',
  success: '#15B097',
  /** Fondo de las etiquetas en verde, p. ej. "Leído" de la firma (D3, 2051:2355). */
  success100: '#E3F6F2',
  /** Fuego de la racha de pagos (D11) y su fondo. */
  streak: '#F05A28',
  streak100: '#FFEDE5',
  error: '#C03744',
  /** Superficie de una tarjeta en estado rechazado (D4 · 6, D10 · 5b). */
  errorSurface: '#FDF4F4',
  /** Borde de esa misma tarjeta. */
  errorBorder: '#EEC4C1',
  /** Texto sobre `errorSurface`: 7,9:1, frente a 5,0:1 de `error`. */
  onErrorSurface: '#8D2832',
  textPrimary: '#0E0E0F',
  black: '#0A0A0B',
  /** Fondo oscuro del onboarding (55:10710). */
  inkBackground: '#151314',
  background: '#FAFAFA',
  surface: '#FFFFFF',
  onPrimary: '#FFFFFF',
  /**
   * Texto sobre las superficies suaves. `success` sobre `success100` da 2,45:1 y `streak` sobre
   * `streak100`, 2,99:1: ninguno llega al AA de 4,5:1, así que las etiquetas necesitan su propio
   * tono. `primary` sobre `primary100` ya pasa (5,5:1); `onPrimary100` existe para que las tres
   * sigan la misma regla.
   */
  onPrimary100: '#253F93',
  onSuccess100: '#0B6B5D',
  onStreak100: '#9C3608',
  /** Fondo detrás de hojas inferiores y diálogos (negro base al 40%). */
  overlay: 'rgba(10, 10, 11, 0.4)',
  /** Aviso de error sobre fondo oscuro (color de error al 20%). */
  errorSurfaceOnDark: 'rgba(192, 55, 68, 0.2)',
} as const;

export const spacing = {
  xxs: 2,
  xs: 6,
  sm: 10,
  m: 14,
  lg: 16,
  l: 20,
  xl: 28,
} as const;

export const radius = {
  xxs: 2,
  s: 4,
  sm: 6,
  base: 8,
  md: 12,
  lg: 24,
  full: 1000,
} as const;

/** Familias cargadas en `fonts.ts`; en Android el peso se elige por familia, no por fontWeight. */
export const fontFamily = {
  light: 'Outfit_300Light',
  regular: 'Outfit_400Regular',
  semibold: 'Outfit_600SemiBold',
} as const;

export type FontWeight = keyof typeof fontFamily;

export const typography = {
  footnote: { fontSize: 10, lineHeight: 12 },
  caption: { fontSize: 12, lineHeight: 14.4 },
  body: { fontSize: 14, lineHeight: 16.8 },
  highlight: { fontSize: 16, lineHeight: 19.2 },
  title: { fontSize: 22, lineHeight: 26.4 },
  display: { fontSize: 28, lineHeight: 33.6 },
  /** Titular del onboarding (55:10721). */
  hero: { fontSize: 32, lineHeight: 38.4 },
} as const;

/** Elevación equivalente en iOS (sombra) y Android (elevation). */
function shadow(height: number, blur: number, opacity: number, elevation: number): ViewStyle {
  return Platform.select<ViewStyle>({
    android: { elevation },
    default: {
      shadowColor: colors.black,
      shadowOffset: { width: 0, height },
      shadowRadius: blur,
      shadowOpacity: opacity,
    },
  });
}

export const elevation = {
  none: {} as ViewStyle,
  sm: shadow(1, 3, 0.08, 1),
  md: shadow(4, 12, 0.12, 4),
} as const;

/** Tamaño mínimo de área táctil recomendado para accesibilidad. */
export const MIN_TOUCH_TARGET = 48;

/** Alto de los botones de acción del Figma. */
export const BUTTON_HEIGHT = 52;
