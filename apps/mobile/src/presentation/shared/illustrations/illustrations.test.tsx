import { render, screen } from '@testing-library/react-native';

import { EmptyState } from '../components/EmptyState';

import {
  CircleIllustration,
  DocumentIllustration,
  ILLUSTRATION_SIZE,
  NoCirclesIllustration,
  NoMovementsIllustration,
  OfflineIllustration,
  PayoutIllustration,
  SavingIllustration,
  StreakIllustration,
} from '.';

/**
 * Las ocho piezas de D16-1. Las fuentes están en `docs/design/ayni-peru/ilustraciones/` y la
 * regla de construcción, en el documento D16: si una pieza cambia, cambia en los dos sitios.
 */
const PIECES = [
  ['junta', CircleIllustration],
  ['ahorro', SavingIllustration],
  ['vacio-juntas', NoCirclesIllustration],
  ['vacio-pagos', NoMovementsIllustration],
  ['documento', DocumentIllustration],
  ['cobro', PayoutIllustration],
  ['racha', StreakIllustration],
  ['sin-conexion', OfflineIllustration],
] as const;

describe('ilustraciones (D16-1)', () => {
  it.each(PIECES)('%s se dibuja', async (_name, Piece) => {
    await render(<Piece />);
    expect(screen.toJSON()).toBeTruthy();
  });

  it.each(PIECES)(
    '%s respeta el lienzo de 160 y el tamaño que se le pide',
    async (_name, Piece) => {
      await render(<Piece size={96} />);
      const svg = screen.toJSON() as { props: Record<string, unknown> };
      // react-native-svg traduce el viewBox a estos cuatro campos.
      expect(svg.props.minX).toBe(0);
      expect(svg.props.minY).toBe(0);
      expect(svg.props.vbWidth).toBe(ILLUSTRATION_SIZE);
      expect(svg.props.vbHeight).toBe(ILLUSTRATION_SIZE);
      expect(svg.props.width).toBe(96);
      expect(svg.props.height).toBe(96);
    },
  );

  /**
   * D16 prohíbe texto dentro del dibujo —el texto va en la pantalla, donde se traduce—, así que
   * una pieza nunca debe anunciarse a un lector de pantalla: lo que se lee es el título del
   * estado vacío, no la ilustración.
   */
  it.each(PIECES)('%s es decorativa', async (_name, Piece) => {
    await render(<Piece />);
    const svg = screen.toJSON() as { props: Record<string, unknown> };
    expect(svg.props.accessibilityElementsHidden).toBe(true);
    expect(svg.props.importantForAccessibility).toBe('no');
  });

  it('EmptyState la pinta junto a su texto', async () => {
    await render(
      <EmptyState
        title="Todavía no estás en ninguna junta"
        illustration={<NoCirclesIllustration />}
      />,
    );
    expect(screen.getByText('Todavía no estás en ninguna junta')).toBeOnTheScreen();
  });
});
