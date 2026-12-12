import { makeShortCode } from '../../../../shared/domain/value-objects/short-code';
import { ValidationError } from '../../../../shared/errors/app-error';

const LENGTH = 8;

export class InvalidInvitationCodeError extends ValidationError {
  constructor() {
    super('El código de la invitación no es válido', { code: 'invalid' });
  }
}

/**
 * El código de una invitación a una junta privada (COPAYNI-161).
 *
 * Ocho caracteres del alfabeto compartido, el mismo que los referidos, porque el caso que lo
 * justifica es el de la familia que se lo dicta por teléfono: la app no tiene enlaces universales
 * todavía, así que teclear el código es el único camino que funciona hoy de punta a punta.
 *
 * Es su propio tipo y no un alias de `ReferralCode` aunque hoy coincidan carácter por carácter:
 * el día que una invitación a una junta tenga que ser más larga, o caducar en el propio código,
 * el alias obligaría a cambiar los dos a la vez.
 */
export const InvitationCode = makeShortCode(LENGTH, () => new InvalidInvitationCodeError());
