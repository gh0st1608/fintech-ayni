import {
  assertBasketRoom,
  OpenCircleLimitError,
} from '@src/modules/circles/domain/services/basket-limit';

/**
 * El tope de juntas abiertas por cesta (COPAYNI-156), con el recuento ya hecho.
 *
 * Aquí vive la frontera: cuándo el tope corta y cuándo deja pasar. Qué cuenta como «abierta» y
 * como «de esta cesta» lo deciden el repositorio y su prueba de integración, no esta función.
 */
describe('assertBasketRoom', () => {
  it('deja abrir mientras queda sitio', () => {
    expect(() => assertBasketRoom(0, 1)).not.toThrow();
    expect(() => assertBasketRoom(2, 3)).not.toThrow();
  });

  it('corta al llegar al tope, y dice el tope y el recuento para poder escribirlo', () => {
    try {
      assertBasketRoom(1, 1);
      fail('debía rechazar');
    } catch (error) {
      expect(error).toBeInstanceOf(OpenCircleLimitError);
      expect((error as OpenCircleLimitError).code).toBe('OPEN_CIRCLE_LIMIT_REACHED');
      // Texto, no números: la app los interpola en un mensaje, no hace aritmética con ellos.
      expect((error as OpenCircleLimitError).details).toEqual({ limit: '1', current: '1' });
    }
  });

  it('corta también por encima del tope', () => {
    /*
     * Pasa de verdad: bajar el parámetro deja a quien ya abrió más juntas de las que el tope nuevo
     * admite. No se le cierra ninguna —el tope es de puerta de entrada—, pero tampoco se le admite
     * la siguiente, que es lo que un `=== limit` habría dejado colar.
     */
    expect(() => assertBasketRoom(3, 1)).toThrow(OpenCircleLimitError);
  });

  it('con el tope en cero no hay tope', () => {
    // La configuración para lanzar sin límite, igual que la puerta de originar en cero.
    expect(() => assertBasketRoom(9, 0)).not.toThrow();
  });
});
