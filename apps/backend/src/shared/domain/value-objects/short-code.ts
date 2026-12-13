import { randomInt } from 'node:crypto';

/**
 * Alfabeto de los códigos que una persona dicta por teléfono: sin 0, O, 1, I ni L.
 *
 * Lo estrenó el código de referido (COPAYNI-51) y lo reutiliza la invitación a una junta privada
 * (COPAYNI-161). Vive aquí, y no en uno de los dos módulos, porque la propiedad que lo justifica
 * no es de referidos ni de juntas: es que una familia se lo va a dictar en voz alta, y un cero y
 * una O suenan igual. Si cada módulo eligiera el suyo, el día que uno añadiera la O el otro
 * seguiría prometiendo que no hay confusiones posibles.
 */
export const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export interface ShortCode {
  /** Un código nuevo, con entropía criptográfica. */
  generate(): string;
  /** Normaliza lo que la persona escribió o pegó; lanza el error del módulo si no vale. */
  parse(value: string): string;
}

/**
 * Un tipo de código corto de `length` caracteres sobre el alfabeto compartido.
 *
 * `onInvalid` lo pone quien lo usa, porque el error es suyo: el contrato de la API distingue un
 * código de referido inválido de una invitación inválida, y que los dos salieran de aquí
 * obligaría a este archivo a conocer los códigos de error de los dos módulos.
 *
 * La unicidad **no** se decide aquí. Con 31 caracteres y 8 posiciones hay 8,5 × 10¹¹
 * combinaciones, que hacen la colisión improbable pero no imposible; quien guarda es quien tiene
 * el índice único y, por tanto, el único que puede afirmar que no se repitió.
 */
export function makeShortCode(length: number, onInvalid: () => Error): ShortCode {
  const format = new RegExp(`^[${SHORT_CODE_ALPHABET}]{${length}}$`);
  return {
    generate(): string {
      return Array.from(
        { length },
        () => SHORT_CODE_ALPHABET[randomInt(SHORT_CODE_ALPHABET.length)],
      ).join('');
    },
    parse(value: string): string {
      const code = value.trim().toUpperCase();
      if (!format.test(code)) throw onInvalid();
      return code;
    },
  };
}
