import { DomainError } from '@/domain/shared/errors/DomainError';

/**
 * Con quién se comparte una junta (COPAYNI-160, COPAYNI-161).
 *
 * En pantalla la elección **no se llama** «pública o privada»: esas son las palabras del dominio
 * y de la API, y las de la persona son «con quién» (D17 §3). El tipo conserva las del dominio
 * porque es lo que viaja al backend; los textos viven en i18n.
 */
export const CIRCLE_VISIBILITIES = ['public', 'private'] as const;
export type CircleVisibility = (typeof CIRCLE_VISIBILITIES)[number];

/** La de siempre: todas las juntas eran públicas antes de COPAYNI-160. */
export const DEFAULT_CIRCLE_VISIBILITY: CircleVisibility = 'public';

export class InvalidCircleVisibilityError extends DomainError {
  readonly code = 'INVALID_CIRCLE_VISIBILITY';
}

/**
 * Lee una visibilidad que llegó del servidor o de un enlace.
 *
 * Un valor desconocido **lanza** en vez de caer en la pública. Si el servidor gana una tercera
 * visibilidad más cerrada que `private`, tratarla como pública sería mostrar una junta a quien no
 * debería verla; fallar es lo que obliga a publicar una app que la entienda.
 */
export function parseCircleVisibility(raw: unknown): CircleVisibility {
  const found = CIRCLE_VISIBILITIES.find((one) => one === raw);
  if (!found) throw new InvalidCircleVisibilityError(`Unknown circle visibility: ${String(raw)}`);
  return found;
}
