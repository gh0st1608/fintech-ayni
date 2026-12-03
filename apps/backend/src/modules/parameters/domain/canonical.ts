/**
 * El texto canónico de un valor de configuración (COPAYNI-133).
 *
 * Una versión publicada guarda texto, igual que una variable de entorno, y el tipo del catálogo
 * dice cómo interpretarlo. Que las dos vías usen la **misma gramática** es lo que hace que publicar
 * una versión no cambie el significado de un valor: una lista y un mapa se escriben separados por
 * comas, como ya se escriben en el entorno.
 */
export function canonicalText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => canonicalText(item) ?? '').join(',');
  }
  // Ningún parámetro del catálogo es un objeto: las claves son escalares, listas o mapas
  // `clave:valor` en texto. Llegar aquí es un error de tipado en el catálogo, y serializarlo
  // daría «[object Object]» como si fuera un valor legítimo.
  throw new TypeError(`Un parámetro de negocio no puede ser un objeto: ${typeof value}`);
}
