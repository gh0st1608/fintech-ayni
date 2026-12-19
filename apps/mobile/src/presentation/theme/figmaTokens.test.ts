import { createHash } from 'node:crypto';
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
 *
 * **La segunda mitad del lazo (T1).** Que el JSON esté al día no significa que el archivo de Figma
 * lo esté: de `tokens.json` a las variables del archivo el paso lo da una persona. `tokens.sync.json`
 * guarda el hash del JSON en el último empuje, así que una deriva entre código y archivo **se ve
 * desde el repositorio** en vez de descubrirse mirando una pantalla. La API de variables de Figma
 * es de plan Enterprise y esta cuenta es Professional, así que comprobarlo contra el archivo desde
 * CI no es una opción; esto sí.
 *
 * Después de empujar los tokens al archivo:
 *
 *     UPDATE_FIGMA_SYNC=1 npx jest figmaTokens
 */
const TOKENS_FILE = join(__dirname, '../../../../../docs/design/ayni-peru/tokens.json');
const SYNC_FILE = join(__dirname, '../../../../../docs/design/ayni-peru/tokens.sync.json');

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

  /**
   * Si esto falla, los tokens cambiaron y el archivo de Figma se quedó con los de antes. El arreglo
   * no es tocar el hash: es empujar los tokens al archivo y **después** regenerar la marca.
   */
  it('el archivo de Figma está sincronizado con estos tokens', () => {
    const digest = createHash('sha256').update(expected, 'utf8').digest('hex');

    if (process.env.UPDATE_FIGMA_SYNC) {
      const previous = existsSync(SYNC_FILE)
        ? (JSON.parse(readFileSync(SYNC_FILE, 'utf8')) as Record<string, unknown>)
        : {};
      writeFileSync(
        SYNC_FILE,
        JSON.stringify(
          {
            $description:
              'Marca de sincronía entre docs/design/ayni-peru/tokens.json y las variables del ' +
              'archivo de Figma «Ayni · Perú». Se regenera con UPDATE_FIGMA_SYNC=1 npx jest ' +
              'figmaTokens, y solo después de haber empujado los tokens al archivo.',
            fileKey: previous.fileKey ?? '5t4foJFcsN4l61zqHNfuOE',
            tokensSha256: digest,
            syncedOn: new Date().toISOString().slice(0, 10),
            /**
             * El empuje no es un volcado 1:1, y conviene que conste: comprobado el 18/12/2026
             * contra las variables del archivo, los 31 colores coinciden uno a uno, las 16
             * dimensiones coinciden en valor pero en Figma se agrupan con barra —`spacing/xxs`
             * frente a `spacing-xxs`—, y la colección Font **no** guarda lo mismo que el código:
             * ahí van familia y estilo («Outfit» + «Light»), que es lo que Figma necesita, y aquí
             * el identificador de la fuente cargada en React Native («Outfit_300Light»).
             */
            mapeo: {
              color: '1:1 por nombre',
              dimension: "mismo valor; en Figma el '-' del grupo es '/'",
              font: 'no se empuja: Figma guarda familia + estilo, el código el identificador de RN',
            },
          },
          null,
          2,
        ) + '\n',
        'utf8',
      );
    }

    expect(existsSync(SYNC_FILE)).toBe(true);
    const sync = JSON.parse(readFileSync(SYNC_FILE, 'utf8')) as { tokensSha256: string };
    expect(sync.tokensSha256).toBe(digest);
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
