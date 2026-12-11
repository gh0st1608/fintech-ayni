import { Circle } from '@src/modules/circles/domain/entities/circle';
import {
  CIRCLE_VISIBILITIES,
  DEFAULT_CIRCLE_VISIBILITY,
  DISCOVERABLE_VISIBILITIES,
  isCircleVisibility,
  isDiscoverable,
  parseCircleVisibility,
} from '@src/modules/circles/domain/value-objects/circle-visibility';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';

const TERMS = CircleTerms.create({
  payout: Money.of(2_400_000, 'PEN'),
  turns: 12,
  startsOn: Period.of(2027, 1),
});

/**
 * La visibilidad de la junta como valor (COPAYNI-160).
 *
 * La exclusión de verdad la hace la consulta, y se comprueba contra PostgreSQL. Lo que se fija
 * aquí es la propiedad de la que depende esa consulta: que la lista sea **blanca**, de modo que
 * un valor nuevo quede fuera del descubrimiento por omisión y no dentro.
 */
describe('Visibilidad de la junta (COPAYNI-160)', () => {
  it('una junta que no declara visibilidad es pública, como todas las anteriores', () => {
    expect(DEFAULT_CIRCLE_VISIBILITY).toBe('public');
    expect(Circle.open({ id: 'c-1', terms: TERMS }).visibility).toBe('public');
    expect(Circle.restore({ id: 'c-1', terms: TERMS, memberships: [] }).isDiscoverable()).toBe(
      true,
    );
  });

  it('una junta privada no es descubrible', () => {
    const circle = Circle.open({ id: 'c-2', terms: TERMS, visibility: 'private' });
    expect(circle.visibility).toBe('private');
    expect(circle.isDiscoverable()).toBe(false);
  });

  it('la lista de descubribles es blanca: lo que no está en ella queda fuera', () => {
    // Es la propiedad que importa, y no la igualdad con `['public']`: el día que `CIRCLE_VISIBILITIES`
    // crezca, esta prueba sigue diciendo lo correcto —el valor nuevo no se descubre hasta que
    // alguien lo decida— en vez de romperse por un cambio que no es el fallo.
    for (const visibility of CIRCLE_VISIBILITIES) {
      expect(isDiscoverable(visibility)).toBe(DISCOVERABLE_VISIBILITIES.includes(visibility));
    }
    expect(DISCOVERABLE_VISIBILITIES).not.toContain('private');
  });

  it('leer la columna vacía da la visibilidad por omisión', () => {
    // Las dos direcciones del despliegue: una fila anterior a la migración y un comando de un
    // cliente publicado que no sabe pedirla.
    expect(parseCircleVisibility(null)).toBe(DEFAULT_CIRCLE_VISIBILITY);
    expect(parseCircleVisibility(undefined)).toBe(DEFAULT_CIRCLE_VISIBILITY);
    expect(parseCircleVisibility('private')).toBe('private');
  });

  it('leer un valor desconocido es un error, no una junta pública', () => {
    // Si esto devolviera `public`, una junta privada guardada con un valor que el código no
    // conoce se recomendaría y se emparejaría. El `CHECK` de la columna hace que no pueda pasar;
    // esto garantiza que, si pasara, se note.
    expect(() => parseCircleVisibility('unlisted')).toThrow(/Visibilidad de junta desconocida/);
    expect(isCircleVisibility('unlisted')).toBe(false);
    expect(isCircleVisibility('public')).toBe(true);
  });
});
