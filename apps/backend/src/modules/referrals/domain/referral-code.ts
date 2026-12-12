import { makeShortCode } from '../../../shared/domain/value-objects/short-code';
import { ValidationError } from '../../../shared/errors/app-error';

const LENGTH = 8;

export class InvalidReferralCodeError extends ValidationError {
  constructor() {
    super('El código de invitación no es válido', { code: 'invalid' });
  }
}

/**
 * Código de invitación del usuario (COPAYNI-51): 8 caracteres sin ambigüedades, en mayúsculas.
 *
 * El alfabeto y el generador son los compartidos (`short-code`), los mismos que usa la invitación
 * a una junta privada. Lo que **no** se comparte es la semántica: un código de referido invita a
 * la aplicación y lo tiene una persona para siempre; el de una junta invita a una junta concreta,
 * es de un solo uso y caduca.
 */
export const ReferralCode = makeShortCode(LENGTH, () => new InvalidReferralCodeError());
