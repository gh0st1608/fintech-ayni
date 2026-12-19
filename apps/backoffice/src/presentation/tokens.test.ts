import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ata los tokens del back-office (`src/index.css`) con la colección «Back-office» del archivo de
 * Figma «Ayni · Perú», y mide su contraste (T2).
 *
 * Existe por tres fallos reales que nadie había medido, porque nada los medía:
 *
 * 1. **El modo oscuro dejaba fuera los tres colores de estado.** `--color-danger` conservaba su
 *    valor claro sobre superficie oscura: 2,51:1, y es el color de los mensajes de error de
 *    formulario. `success` daba 3,16:1 y `warning` 3,87:1.
 * 2. **`--color-warning` tampoco pasaba en claro:** 4,24:1 sobre blanco. Ahora es `#9c5c00`.
 * 3. **Los seis colores de las cajas de aviso vivían a pelo** en `docs/design/propuestas.css` y
 *    como variables sueltas en Figma, pero no existían como tokens aquí.
 *
 * Igual que `figmaTokens.test.ts` en la app, el JSON para Figma se regenera:
 *
 *     UPDATE_BACKOFFICE_TOKENS=1 npx jest tokens
 */
const CSS_FILE = join(__dirname, '../index.css');
const TOKENS_FILE = join(__dirname, '../../../../docs/design/ayni-peru/tokens-backoffice.json');

type Palette = Record<string, string>;

/** Lee los `--color-*` de un bloque del CSS, en orden de aparición. */
function readColors(block: string): Palette {
  const colors: Palette = {};
  for (const match of block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) colors[name] = value;
  }
  return colors;
}

/** Falla con el nombre del token en vez de propagar un `undefined` hasta la fórmula. */
function tone(palette: Palette, name: string): string {
  const value = palette[name];
  if (value === undefined) throw new Error(`index.css no declara --color-${name}`);
  return value;
}

function readBlocks(): { light: Palette; dark: Palette } {
  const css = readFileSync(CSS_FILE, 'utf8');
  const theme = /@theme\s*\{([\s\S]*?)\n\}/.exec(css);
  const dark = /@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([\s\S]*?)\n {2}\}/.exec(
    css,
  );
  if (theme === null || dark === null) {
    throw new Error('index.css cambió de forma: no se encontró @theme o el bloque de modo oscuro');
  }
  return { light: readColors(theme[1] ?? ''), dark: readColors(dark[1] ?? '') };
}

/** Luminancia relativa de WCAG 2.1, con la corrección sRGB. */
function luminance(hex: string): number {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)]
    .map((part) => parseInt(part, 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

const AA = 4.5;
const NON_TEXT_AA = 3;

/** Los que pintan texto y por tanto se miden contra 4,5:1. */
const TEXT_TOKENS = ['ink', 'ink-soft', 'brand', 'brand-strong', 'danger', 'warning', 'success'];
const STATES = ['ok', 'warn', 'bad'];

describe('tokens del back-office', () => {
  const { light, dark } = readBlocks();

  it('el JSON publicado para Figma dice lo mismo que index.css', () => {
    const expected =
      JSON.stringify(
        {
          $description:
            'Tokens del back-office generados desde apps/backoffice/src/index.css, para la ' +
            'colección «Back-office» del archivo de Figma «Ayni · Perú». No editar a mano: se ' +
            'regenera con UPDATE_BACKOFFICE_TOKENS=1 npx jest tokens.',
          fileKey: '5t4foJFcsN4l61zqHNfuOE',
          collection: 'Back-office',
          modes: { light: 'Claro', dark: 'Oscuro' },
          color: Object.fromEntries(
            Object.keys(light).map((name) => [
              name,
              { $type: 'color', light: tone(light, name), dark: dark[name] ?? tone(light, name) },
            ]),
          ),
        },
        null,
        2,
      ) + '\n';

    if (process.env.UPDATE_BACKOFFICE_TOKENS) writeFileSync(TOKENS_FILE, expected, 'utf8');

    expect(existsSync(TOKENS_FILE)).toBe(true);
    expect(readFileSync(TOKENS_FILE, 'utf8')).toBe(expected);
  });

  it('el modo oscuro no deja ningún color con su valor claro', () => {
    expect(Object.keys(light).filter((name) => dark[name] === undefined)).toEqual([]);
  });

  describe.each([
    ['claro', 'light'],
    ['oscuro', 'dark'],
  ])('modo %s', (_label, mode) => {
    const palette = mode === 'light' ? light : dark;

    it.each(TEXT_TOKENS)('%s alcanza 4,5:1 sobre surface y sobre canvas', (token) => {
      expect(contrast(tone(palette, token), tone(palette, 'surface'))).toBeGreaterThanOrEqual(AA);
      expect(contrast(tone(palette, token), tone(palette, 'canvas'))).toBeGreaterThanOrEqual(AA);
    });

    it.each(STATES)('el texto del aviso %s se lee sobre su propio fondo', (state) => {
      const surface = tone(palette, `${state}-surface`);
      expect(contrast(tone(palette, 'ink'), surface)).toBeGreaterThanOrEqual(AA);
    });
  });

  /**
   * En claro el borde fino es decorativo —el estado lo lleva la barra izquierda en el color base—,
   * pero en oscuro el tinte del fondo es tan cercano a la superficie que el borde pasa a ser lo
   * que delimita la caja, y entonces sí le aplica el 3:1 de contraste no textual.
   */
  it.each(STATES)('en oscuro, el borde del aviso %s llega al 3:1', (state) => {
    const border = tone(dark, `${state}-border`);
    expect(contrast(border, tone(dark, 'surface'))).toBeGreaterThanOrEqual(NON_TEXT_AA);
  });
});
