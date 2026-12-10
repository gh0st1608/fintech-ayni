/**
 * Las ocho piezas de D16-1, aprobadas por el PO el 8/12/2026.
 *
 * La regla de construcción está en `docs/design/d16-servicio-carrusel-ilustraciones.html` y las
 * fuentes, en `docs/design/ayni-peru/ilustraciones/`: lienzo de 160×160, círculo de fondo de radio
 * 66, trazo de 4 con extremos redondeados, solo colores de `tokens.ts` y ningún texto dentro del
 * dibujo. Si cambia una pieza, se cambia en los dos sitios.
 */
export { ILLUSTRATION_SIZE, type IllustrationProps } from './IllustrationCanvas';
export { CircleIllustration } from './CircleIllustration';
export { DocumentIllustration } from './DocumentIllustration';
export { ImageIllustration } from './ImageIllustration';
export { NoCirclesIllustration } from './NoCirclesIllustration';
export { NoMovementsIllustration } from './NoMovementsIllustration';
export { OfflineIllustration } from './OfflineIllustration';
export { PayoutIllustration } from './PayoutIllustration';
export { SavingIllustration } from './SavingIllustration';
export { StreakIllustration } from './StreakIllustration';
