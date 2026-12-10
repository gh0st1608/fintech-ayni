import { colors } from './tokens';

/**
 * Mide los pares texto/fondo del sistema contra el **AA de WCAG 2.1**: 4,5:1 para texto normal.
 *
 * Existe por un fallo real: `Badge` con tono `successSubtle` pintaba `success` sobre `success100`,
 * que da 2,45:1, y el chip de racha hacía lo mismo con `streak` sobre `streak100` (2,99:1). Nadie
 * lo vio hasta que se midió, porque los dos colores son «de la misma familia» y el resultado
 * parece correcto. De ahí los tokens `onPrimary100`, `onSuccess100` y `onStreak100`.
 *
 * La prueba tiene **dos listas**. `PASSING` son los pares que la app ya cumple y que nadie debe
 * romper. `KNOWN_DEBT` son los que **hoy no cumplen** y cuya corrección cambia un color a la
 * vista, así que es decisión de UX y no de quien toca el código: están medidos aquí para que la
 * deuda tenga número y para que, cuando se arreglen, haya que moverlos de lista a conciencia.
 */

/** Luminancia relativa de WCAG 2.1, con la corrección sRGB. */
function luminance(hex: string): number {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)]
    .map((part) => parseInt(part, 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

export function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

const AA = 4.5;

/** Pares que la app pinta hoy y que cumplen. Cada uno dice dónde, para poder comprobarlo. */
const PASSING: readonly { where: string; text: string; background: string }[] = [
  { where: 'Badge · primary', text: colors.onPrimary, background: colors.primary },
  { where: 'Badge · subtle', text: colors.onPrimary100, background: colors.primary100 },
  { where: 'Badge · successSubtle', text: colors.onSuccess100, background: colors.success100 },
  { where: 'MonthChip · al día', text: colors.onStreak100, background: colors.streak100 },
  { where: 'Tarjeta rechazada', text: colors.onErrorSurface, background: colors.errorSurface },
  { where: 'Texto principal', text: colors.textPrimary, background: colors.background },
  { where: 'Texto principal sobre tarjeta', text: colors.textPrimary, background: colors.surface },
  { where: 'Texto secundario', text: colors.neutral600, background: colors.surface },
  { where: 'Enlace sobre tarjeta', text: colors.primary, background: colors.surface },
  { where: 'Error sobre fondo', text: colors.error, background: colors.background },
];

/**
 * Deuda medida. Arreglarla cambia un color visible, así que no se hace de paso: está en
 * `docs/design/ayni-peru/README.md` §6 (A1 y A2).
 */
const KNOWN_DEBT: readonly { where: string; text: string; background: string }[] = [
  // A1 · el verde de marca es demasiado claro para texto blanco. Dos salidas, las dos pasan:
  // texto `textPrimary` encima (7,06:1) o un verde más oscuro de fondo (#0B6B5D, 6,41:1).
  { where: 'Badge · success', text: colors.onPrimary, background: colors.success },
  // A2 · el texto secundario del sistema. Se usa en 35 sitios: cambiarlo es transversal.
  { where: 'neutral500 sobre tarjeta', text: colors.neutral500, background: colors.surface },
  { where: 'neutral500 sobre fondo', text: colors.neutral500, background: colors.background },
  // Mismo caso en los colores de estado cuando hacen de texto sobre blanco.
  { where: 'success como texto', text: colors.success, background: colors.surface },
  { where: 'streak como texto', text: colors.streak, background: colors.surface },
];

describe('contraste de los tokens (WCAG AA)', () => {
  it.each(PASSING)('$where alcanza 4,5:1', ({ text, background }) => {
    expect(contrast(text, background)).toBeGreaterThanOrEqual(AA);
  });

  /**
   * Si uno de estos empieza a cumplir, la prueba falla a propósito: significa que se arregló y
   * que su línea tiene que subir a `PASSING`. Una lista de deuda que no se mantiene miente.
   */
  it.each(KNOWN_DEBT)('$where sigue sin llegar al AA (deuda conocida)', ({ text, background }) => {
    expect(contrast(text, background)).toBeLessThan(AA);
  });

  /**
   * El fallo concreto que motivó los tokens: si alguien «simplifica» volviendo al color fuerte de
   * la familia, esto lo para. No es una preferencia estética, son los números de WCAG.
   */
  it('el color fuerte de cada familia NO sirve como texto sobre su superficie suave', () => {
    expect(contrast(colors.success, colors.success100)).toBeLessThan(AA);
    expect(contrast(colors.streak, colors.streak100)).toBeLessThan(AA);
  });

  it('calcula bien los extremos conocidos', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});
