/**
 * Quién puede llegar a una junta sin que nadie la invite (COPAYNI-160).
 *
 * - `public`: entra en el carrusel de recomendadas y en el emparejamiento automático. Es lo que
 *   son todas las juntas anteriores a esta columna, y el valor por omisión.
 * - `private`: solo se entra por invitación (COPAYNI-161, COPAYNI-162). No aparece en ningún
 *   camino de descubrimiento.
 *
 * Es una lista cerrada y no un booleano a propósito: `isPrivate` obligaría a renombrar la columna
 * el día que exista una tercera forma de llegar —una junta enlazable, por ejemplo—, y sobre todo
 * un booleano no se puede filtrar con una lista blanca, que es lo que hace segura la exclusión.
 */
export const CIRCLE_VISIBILITIES = ['public', 'private'] as const;

export type CircleVisibility = (typeof CIRCLE_VISIBILITIES)[number];

/**
 * La visibilidad de una junta que no declara ninguna.
 *
 * Vale para las dos direcciones: las filas anteriores a la migración y los comandos de los
 * clientes publicados, que no saben pedirla. En ambos casos la respuesta correcta es la misma que
 * tenían: pública.
 */
export const DEFAULT_CIRCLE_VISIBILITY: CircleVisibility = 'public';

/**
 * Las visibilidades que un camino de descubrimiento puede ofrecer a quien no fue invitado.
 *
 * Lista blanca y no lista negra: lo que no está aquí queda **fuera**. Si mañana se añade un
 * tercer valor a `CIRCLE_VISIBILITIES` y nadie se acuerda de esta constante, la junta nueva no
 * se recomienda ni se empareja, que es el fallo barato. Con `visibility <> 'private'` el olvido
 * tendría el signo contrario: se emparejaría a un desconocido con una junta que no debía verse.
 */
export const DISCOVERABLE_VISIBILITIES: readonly CircleVisibility[] = ['public'];

/**
 * Si esa visibilidad puede ofrecerse a quien no fue invitado.
 *
 * Un solo sitio donde se consulta la lista blanca, para que la consulta de PostgreSQL y los
 * dobles de prueba no puedan discrepar: el doble que decidiera por su cuenta con `!== 'private'`
 * sería más permisivo que la consulta y dejaría las pruebas verdes sobre una exclusión que no
 * existe en el adaptador real.
 */
export function isDiscoverable(visibility: CircleVisibility): boolean {
  return DISCOVERABLE_VISIBILITIES.includes(visibility);
}

export function isCircleVisibility(value: unknown): value is CircleVisibility {
  return CIRCLE_VISIBILITIES.includes(value as CircleVisibility);
}

/**
 * La visibilidad guardada en una fila, o la por omisión si la columna viene vacía.
 *
 * Un valor desconocido **sí** es un error: la columna tiene un `CHECK`, así que leer algo que no
 * está en la lista significa que el esquema y el código no corresponden, y seguir adelante
 * tratándolo como pública es exactamente la forma de filtrar una junta privada por accidente.
 */
export function parseCircleVisibility(value: string | null | undefined): CircleVisibility {
  if (value === null || value === undefined) return DEFAULT_CIRCLE_VISIBILITY;
  if (!isCircleVisibility(value)) {
    throw new Error(`Visibilidad de junta desconocida: ${value}`);
  }
  return value;
}
