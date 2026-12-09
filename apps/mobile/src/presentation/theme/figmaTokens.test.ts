import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BUTTON_HEIGHT,
  colors,
  fontFamily,
  MIN_TOUCH_TARGET,
  radius,
  spacing,
  typography,
} from './tokens';

/**
 * Exporta los tokens a formato DTCG para la biblioteca de Figma «Ayni · Perú»
 * (paso 1 de `docs/design/ayni-peru/README.md`).
 *
 * La prueba existe para que el archivo de Figma y el código no se separen: si alguien cambia
 * `tokens.ts` y no regenera el JSON, falla. Para regenerarlo:
 *
 *     UPDATE_FIGMA_TOKENS=1 npx jest figmaTokens
 *
 * No incluye `elevation`, que no es un valor sino dos —sombra en iOS y `elevation` en Android—:
 * esos van descritos en `docs/design/ayni-peru/componentes.md`.
 */
const TOKENS_FILE = join(__dirname, '../../../../../docs/design/ayni-peru/tokens.json');

type Token = { $type: string; $value: string | number };
type Group = Record<string, Token | Record<string, Token>>;

const px = (value: number): Token => ({ $type: 'dimension', $value: `${value}px` });

function build(): Record<string, unknown> {
  const color: Group = {};
  for (const [name, value] of Object.entries(colors)) {
    color[name] = { $type: 'color', $value: value };
  }

  const dimension: Group = {};
  for (const [name, value] of Object.entries(spacing)) {
    dimension[`spacing-${name}`] = px(value);
  }
  for (const [name, value] of Object.entries(radius)) {
    dimension[`radius-${name}`] = px(value);
  }
  dimension['min-touch-target'] = px(MIN_TOUCH_TARGET);
  dimension['button-height'] = px(BUTTON_HEIGHT);

  const text: Record<string, Record<string, Token>> = {};
  for (const [name, value] of Object.entries(typography)) {
    text[name] = {
      fontSize: px(value.fontSize),
      lineHeight: px(value.lineHeight),
    };
  }

  const font: Group = {};
  for (const [name, value] of Object.entries(fontFamily)) {
    font[name] = { $type: 'fontFamily', $value: value };
  }

  return {
    $description:
      'Tokens de Ayni generados desde apps/mobile/src/presentation/theme/tokens.ts. ' +
      'No editar a mano: se regenera con UPDATE_FIGMA_TOKENS=1 npx jest figmaTokens.',
    color,
    dimension,
    font,
    text,
  };
}

describe('Tokens para la biblioteca de Figma', () => {
  const expected = JSON.stringify(build(), null, 2) + '\n';

  it('el JSON publicado dice lo mismo que tokens.ts', () => {
    if (process.env.UPDATE_FIGMA_TOKENS) {
      writeFileSync(TOKENS_FILE, expected, 'utf8');
    }

    expect(existsSync(TOKENS_FILE)).toBe(true);
    expect(readFileSync(TOKENS_FILE, 'utf8')).toBe(expected);
  });

  it('exporta todos los tokens, para que la biblioteca no se quede corta', () => {
    const tokens = build();
    expect(Object.keys(tokens.color as object)).toHaveLength(Object.keys(colors).length);
    expect(Object.keys(tokens.text as object)).toHaveLength(Object.keys(typography).length);
    expect(Object.keys(tokens.dimension as object)).toHaveLength(
      Object.keys(spacing).length + Object.keys(radius).length + 2,
    );
  });
});
