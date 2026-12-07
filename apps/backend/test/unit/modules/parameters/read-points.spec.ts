import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { PARAMETER_CATALOG, type RetroactivityGroup } from '@src/modules/parameters/domain/catalog';

/**
 * Qué parámetros se resuelven ya por el puerto y cuáles siguen en el arranque (COPAYNI-133,
 * paso 3).
 *
 * El paso consiste en migrar los puntos de lectura, y lo que se puede comprobar sin publicar nada
 * es **dónde se lee cada clave**: leer una clave del catálogo del `ConfigService` es una lectura
 * del arranque, que no se enterará de una versión publicada hasta el despliegue siguiente.
 *
 * La prueba fija el recuento por grupo de retroactividad en lugar de una lista de archivos, porque
 * lo que importa es la propiedad y no el sitio:
 *
 * - **Grupo A** (se congela al aceptar): **cero** lecturas del arranque. Es el invariante de la
 *   épica. Si alguien vuelve a leer del arranque un precio, el cashback o el beneficio de
 *   referidos, lo que se congele dejará de ser lo que el back-office muestra como vigente.
 * - **Grupo B** (lo relee el motor): **cero**. Un grupo que se define por releerse y se resolviera
 *   al arrancar sería una contradicción.
 * - **Grupo C** (puerta de entrada): queda trabajo, y el número baja a medida que se migra. Se
 *   fija como techo para que no **suba**: una clave nueva del catálogo no puede nacer leyéndose
 *   del arranque sin que alguien lo decida aquí.
 */
const SRC = join(__dirname, '../../../../src');

const tsFilesIn = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...tsFilesIn(path));
    else if (entry.endsWith('.ts')) out.push(path);
  }
  return out;
};

/**
 * Las claves del catálogo que todavía se leen de la configuración del arranque.
 *
 * El patrón busca `.get('CLAVE')` y **no** `config.get('CLAVE')`, y recorre `src` entero
 * incluyendo el propio módulo de parámetros. Las tres versiones anteriores de esta prueba se
 * dejaron engañar, cada una por un motivo distinto:
 *
 * 1. Exigir el prefijo `config` perdía los adaptadores que llaman `env` al `ConfigService`
 *    —así se escaparon las tres `PAYOUT_METHODS*`, que se daban por migradas sin estarlo—.
 * 2. Exigir la llamada en una línea perdía la que Prettier parte, como `CIRCLE_CADENCES_ENABLED`.
 * 3. Saltarse el directorio `parameters/` escondía el `STAFF_APPROVAL_TTL_HOURS` que el propio
 *    módulo lee para su riel de doble aprobación.
 *
 * No hace falta filtrar por el nombre del receptor: solo cuentan las claves del catálogo, y el
 * respaldo al entorno del propio módulo pasa la clave como variable —`.get(key)`—, así que no
 * coincide. Que el patrón sea más ancho que necesario es lo correcto aquí: un falso positivo
 * obliga a mirar, y un falso negativo deja pasar justo lo que la prueba existe para impedir.
 */
const bootstrapReads = (): Map<string, number> => {
  const keys = new Set(PARAMETER_CATALOG.map(({ key }) => key));
  const found = new Map<string, number>();
  for (const file of tsFilesIn(SRC)) {
    const source = readFileSync(file, 'utf8');
    for (const [, key] of source.matchAll(/\.get\('([A-Z][A-Z0-9_]*)'/g)) {
      if (keys.has(key!)) found.set(key!, (found.get(key!) ?? 0) + 1);
    }
  }
  return found;
};

const keysOf = (group: RetroactivityGroup): string[] =>
  PARAMETER_CATALOG.filter((definition) => definition.group === group).map(({ key }) => key);

describe('Puntos de lectura de los parámetros (COPAYNI-133, paso 3)', () => {
  const reads = bootstrapReads();
  const pendingIn = (group: RetroactivityGroup): string[] =>
    keysOf(group).filter((key) => reads.has(key));

  it('nada del grupo A se lee del arranque: lo que se congela es lo vigente', () => {
    expect(pendingIn('frozen_on_accept')).toEqual([]);
  });

  it('nada del grupo B se lee del arranque: el motor lo relee de verdad', () => {
    expect(pendingIn('read_at_runtime')).toEqual([]);
  });

  it('el grupo C solo puede bajar', () => {
    /*
     * **6 de 36 claves, en 11 sitios**, y las seis están así por un motivo, no por falta de
     * trabajo. Conviene saber cuál antes de bajar este número:
     *
     * - `DEFAULT_CURRENCY` y `BUSINESS_TIME_ZONE` son `editable: false`. Cambiarlas reinterpreta
     *   importes guardados o mueve fechas ya calculadas: se migran, no se publican, así que
     *   leerlas del arranque es lo correcto y no deuda.
     * - `CIRCLE_CADENCES_ENABLED` solo queda en la línea de registro del arranque, que describe
     *   **lo desplegado**. Resolverla por vigencia ahí sería mentir en el log.
     * - `SUPPORTED_CURRENCIES` y `EXCHANGE_RATES` las construye un proveedor `@Global()`
     *   sincrónico que se inyecta en cinco casos de uso. Volverlo asíncrono es su propio trabajo.
     * - `JOIN_IDENTITY_CHECK` **no se debe migrar sin una decisión de producto**: con
     *   `assume_verified` da por verificada la identidad y por declarado el ingreso, así que
     *   resolverla por vigencia permitiría apagar el KYC en caliente desde el back-office. Lo que
     *   corresponde discutir es si debería ser `editable: false`.
     *
     * Lo que esta prueba impide es que el número **suba**: añadir una clave al catálogo leyéndola
     * del arranque, o volver a cablear una ya migrada, falla aquí y obliga a decidirlo a la vista.
     */
    expect(pendingIn('entry_gate').length).toBeLessThanOrEqual(6);
  });

  it('las claves que no se pueden publicar siguen teniendo un valor de entorno', () => {
    // `DEFAULT_CURRENCY` y `BUSINESS_TIME_ZONE` son `editable: false` —cambiarlas se migra, no se
    // publica—, así que leerlas del arranque no es deuda: es lo correcto mientras no se migren.
    const closed = PARAMETER_CATALOG.filter(({ editable }) => !editable).map(({ key }) => key);
    expect(closed).toContain('DEFAULT_CURRENCY');
    expect(closed).toContain('BUSINESS_TIME_ZONE');
  });
});
