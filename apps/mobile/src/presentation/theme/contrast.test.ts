import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { colors } from './tokens';

/**
 * Mide los pares texto/fondo del sistema contra el **AA de WCAG 2.1**: 4,5:1 para texto normal.
 *
 * Existe por un fallo real: `Badge` con tono `successSubtle` pintaba `success` sobre `success100`,
 * que da 2,45:1, y el chip de racha hacía lo mismo con `streak` sobre `streak100` (2,99:1). Nadie
 * lo vio hasta que se midió, porque los dos colores son «de la misma familia» y el resultado
 * parece correcto. De ahí los tokens `onPrimary100`, `onSuccess100` y `onStreak100`.
 *
 * La prueba tiene **tres listas**. `PASSING` son los pares que la app ya cumple y que nadie debe
 * romper. `KNOWN_DEBT` son los que **hoy no cumplen** y cuya corrección cambia un color a la
 * vista, así que es decisión de UX y no de quien toca el código: están medidos aquí para que la
 * deuda tenga número y para que, cuando se arreglen, haya que moverlos de lista a conciencia.
 * `NON_TEXT` son los que **no son texto** —iconos y bordes—, que WCAG mide contra 3:1 y no 4,5:1.
 *
 * A2 se resolvió así (18/12/2026): `neutral500` daba 3,72:1 y era el texto secundario del sistema
 * en 45 sitios. Esos 45 pasaron a `neutral600` (5,15:1), que ya existía y ya cumplía, y
 * `neutral500` se quedó **solo** en los siete usos que no son texto. Que no vuelva a usarse como
 * texto no lo garantiza un color, sino la guarda de uso del final de este archivo.
 *
 * A1 se cerró el 19/12/2026, y es el caso que destapó esta prueba: el `Badge` sólido pintaba
 * `onPrimary` sobre `success`, 2,73:1. UX eligió bajar el fondo a `onSuccess100` (`#0B6B5D`),
 * 6,41:1 —un hex que ya estaba en la paleta, así que la corrección no añadió ningún color.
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
  // A1, resuelto el 19/12/2026: el fondo bajó de `success` (2,73:1) a `onSuccess100`.
  { where: 'Badge · success', text: colors.onPrimary, background: colors.onSuccess100 },
  { where: 'Badge · subtle', text: colors.onPrimary100, background: colors.primary100 },
  { where: 'Badge · successSubtle', text: colors.onSuccess100, background: colors.success100 },
  { where: 'MonthChip · al día', text: colors.onStreak100, background: colors.streak100 },
  { where: 'Tarjeta rechazada', text: colors.onErrorSurface, background: colors.errorSurface },
  { where: 'Texto principal', text: colors.textPrimary, background: colors.background },
  { where: 'Texto principal sobre tarjeta', text: colors.textPrimary, background: colors.surface },
  { where: 'Texto secundario', text: colors.neutral600, background: colors.surface },
  { where: 'Texto secundario sobre fondo', text: colors.neutral600, background: colors.background },
  { where: 'Enlace sobre tarjeta', text: colors.primary, background: colors.surface },
  { where: 'Error sobre fondo', text: colors.error, background: colors.background },
];

/**
 * Deuda medida. Arreglarla cambia un color visible, así que no se hace de paso: es decisión de
 * UX, y está en `docs/design/ayni-peru/README.md` §6.
 */
const KNOWN_DEBT: readonly { where: string; text: string; background: string }[] = [
  // Los colores de estado cuando hacen de texto sobre blanco. A1 era el tercero de la lista y
  // se cerró el 19/12/2026: el `Badge` sólido ya está arriba, entre los que cumplen.
  { where: 'success como texto', text: colors.success, background: colors.surface },
  { where: 'streak como texto', text: colors.streak, background: colors.surface },
];

/**
 * Lo que `neutral500` sí puede ser: iconos y bordes. WCAG 2.1 mide el contraste no textual
 * (1.4.11) contra **3:1**, y ahí cumple de sobra. Es la otra mitad de A2: el token no se retira,
 * se acota.
 */
const NON_TEXT: readonly { where: string; ink: string; background: string }[] = [
  { where: 'Icono neutro sobre tarjeta', ink: colors.neutral500, background: colors.surface },
  { where: 'Icono neutro sobre fondo', ink: colors.neutral500, background: colors.background },
  { where: 'Borde del radio', ink: colors.neutral500, background: colors.surface },
];

const NON_TEXT_AA = 3;

/**
 * Los únicos sitios donde `neutral500` puede aparecer, con su línea. Son iconos y un borde: si
 * alguien lo usa de nuevo como color de texto, esta lista deja de cuadrar y la prueba lo dice con
 * el fichero en la mano. Mover una de estas líneas obliga a actualizar su número aquí, que es
 * justo el momento de preguntarse si sigue siendo un icono.
 */
const NEUTRAL_500_ALLOWED: readonly string[] = [
  'circles/screens/CircleDetailScreen.tsx: TURN_ICONS.upcoming',
  'circles/screens/CircleDetailScreen.tsx: TURN_ICONS.vacant',
  'documents/screens/DocumentsScreen.tsx: STATUS_ICON.notSubmitted',
  'home/components/PaymentStreakButton.tsx: icono del mes pendiente',
  'payment/screens/PayoutEligibilityScreen.tsx: STATUS_ICON.unavailable',
  'payment/screens/SavedCardsScreen.tsx: borde del radio',
  'profile/screens/ProfileScreen.tsx: avatar por defecto',
];

/** Recorre `presentation/` y devuelve cada línea que menciona el token, sin los tokens ni esta prueba. */
function neutral500Usages(): string[] {
  const root = join(__dirname, '..');
  const found: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.tsx?$/.test(entry.name)) continue;
      if (full.includes(join('theme', 'tokens.ts')) || entry.name === 'contrast.test.ts') continue;
      readFileSync(full, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (line.includes('colors.neutral500')) {
            found.push(
              `${full
                .slice(root.length + 1)
                .split('\\')
                .join('/')}:${index + 1}`,
            );
          }
        });
    }
  };

  walk(root);
  return found.sort();
}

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

  it.each(NON_TEXT)('$where alcanza 3:1, que es su barra', ({ ink, background }) => {
    expect(contrast(ink, background)).toBeGreaterThanOrEqual(NON_TEXT_AA);
  });

  /**
   * La guarda de A2. `neutral500` no llega al AA como texto, así que la regla no es «elige bien el
   * color» sino «este token solo pinta iconos y bordes». Una regla que no se comprueba dura un PR.
   */
  it('neutral500 solo se usa donde no es texto', () => {
    expect(neutral500Usages()).toHaveLength(NEUTRAL_500_ALLOWED.length);
  });

  it('calcula bien los extremos conocidos', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});
