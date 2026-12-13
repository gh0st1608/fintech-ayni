import { LocalDate } from '../../../../../src/shared/domain/value-objects/local-date';
import {
  CircleInvitation,
  InvitationLabelRequiredError,
  InvitationNotUsableError,
} from '../../../../../src/modules/circles/domain/entities/circle-invitation';
import { InvitationCode } from '../../../../../src/modules/circles/domain/value-objects/invitation-code';
import { InvalidInvitationCodeError } from '../../../../../src/modules/circles/domain/value-objects/invitation-code';
import { SHORT_CODE_ALPHABET } from '../../../../../src/shared/domain/value-objects/short-code';

const START = LocalDate.parse('2027-06-01');
const BEFORE = LocalDate.parse('2027-05-20');
const AFTER = LocalDate.parse('2027-06-02');
const NOW = new Date('2027-05-20T10:00:00.000Z');

function invitation(overrides: Partial<Parameters<typeof CircleInvitation.restore>[0]> = {}) {
  return CircleInvitation.restore({
    id: 'inv-1',
    circleId: 'circle-1',
    code: 'R7KQ2MXH',
    label: 'Hermano',
    invitedBy: 'carlos',
    createdAt: NOW,
    expiresOn: START,
    ...overrides,
  });
}

describe('La invitación a una junta privada (COPAYNI-161)', () => {
  it('nace utilizable y pendiente', () => {
    const one = invitation();

    expect(one.isUsableOn(BEFORE)).toBe(true);
    expect(one.statusOn(BEFORE)).toBe('pending');
    expect(one.blockerOn(BEFORE)).toBeNull();
  });

  it('vence el día que empieza la junta, no antes', () => {
    const one = invitation();

    expect(one.isUsableOn(START)).toBe(true);
    expect(one.statusOn(AFTER)).toBe('expired');
    expect(one.blockerOn(AFTER)).toBe('expired');
  });

  it('anularla la deja sin servir', () => {
    const revoked = invitation().revoke(NOW, BEFORE);

    expect(revoked.statusOn(BEFORE)).toBe('revoked');
    expect(revoked.isUsableOn(BEFORE)).toBe(false);
    expect(revoked.revokedAt).toEqual(NOW);
  });

  it('no se anula dos veces: la segunda llegó tarde y hay que decirlo', () => {
    const revoked = invitation().revoke(NOW, BEFORE);

    expect(() => revoked.revoke(NOW, BEFORE)).toThrow(InvitationNotUsableError);
  });

  it('no se anula una que ya se usó: sacar a alguien de la junta es otra operación', () => {
    const accepted = invitation().accept('hermano', NOW, BEFORE);

    expect(() => accepted.revoke(NOW, BEFORE)).toThrow(
      expect.objectContaining({ code: 'INVITATION_NOT_USABLE', blocker: 'already_used' }),
    );
  });

  it('se usa una sola vez', () => {
    const accepted = invitation().accept('hermano', NOW, BEFORE);

    expect(accepted.statusOn(BEFORE)).toBe('accepted');
    expect(accepted.acceptedBy).toBe('hermano');
    expect(() => accepted.accept('otro', NOW, BEFORE)).toThrow(InvitationNotUsableError);
  });

  it('una vencida no se puede usar aunque nadie la haya tocado', () => {
    expect(() => invitation().accept('hermano', NOW, AFTER)).toThrow(
      expect.objectContaining({ blocker: 'expired' }),
    );
  });

  /*
   * El orden de los motivos no es cosmético: quien recibe el enlace tiene que saber qué pedir.
   * «Alguien entró con ella» le dice que pida otra; «venció» le diría que la junta ya empezó, que
   * es falso si todavía quedan turnos.
   */
  it('una usada que además venció dice que se usó, que es lo que de verdad pasó', () => {
    const accepted = invitation().accept('hermano', NOW, BEFORE);

    expect(accepted.blockerOn(AFTER)).toBe('already_used');
  });

  it('una anulada que además venció dice que se anuló', () => {
    const revoked = invitation().revoke(NOW, BEFORE);

    expect(revoked.blockerOn(AFTER)).toBe('revoked');
  });

  it('rechazarla la deja sin servir, y guarda cuándo y no quién (COPAYNI-162)', () => {
    const declined = invitation().decline(NOW, BEFORE);

    expect(declined.statusOn(BEFORE)).toBe('declined');
    expect(declined.isUsableOn(BEFORE)).toBe(false);
    expect(declined.declinedAt).toEqual(NOW);
    // «No queda nada registrado contra mí»: la fecha es todo lo que se guarda.
    expect(declined.acceptedBy).toBeNull();
  });

  it('una rechazada no se acepta, ni se anula, ni se vuelve a rechazar', () => {
    const declined = invitation().decline(NOW, BEFORE);

    expect(() => declined.accept('hermano', NOW, BEFORE)).toThrow(
      expect.objectContaining({ blocker: 'declined' }),
    );
    expect(() => declined.revoke(NOW, BEFORE)).toThrow(
      expect.objectContaining({ blocker: 'declined' }),
    );
    expect(() => declined.decline(NOW, BEFORE)).toThrow(
      expect.objectContaining({ blocker: 'declined' }),
    );
  });

  /*
   * Rechazar una vencida sí se admite, y el motivo pasa a ser el rechazo: la persona contestó, y
   * «dijo que no» describe mejor lo que pasó que «se le pasó el plazo».
   */
  it('una vencida se puede rechazar, y entonces dice que se rechazó', () => {
    const declined = invitation().decline(NOW, AFTER);

    expect(declined.blockerOn(AFTER)).toBe('declined');
  });

  /*
   * Quien vuelve a abrir el enlace que ya usó no es quien recibió un reenvío: para él la
   * invitación no está «usada por otro», está usada por él, y la pantalla dice que está dentro.
   */
  it('distingue a quien la usó de cualquier otro (COPAYNI-162)', () => {
    const accepted = invitation().accept('hermano', NOW, BEFORE);

    expect(accepted.wasAcceptedBy('hermano')).toBe(true);
    expect(accepted.wasAcceptedBy('otro')).toBe(false);
    expect(invitation().wasAcceptedBy('hermano')).toBe(false);
  });

  it('el nombre es obligatorio: sin él la pantalla no puede decir quién falta', () => {
    expect(() => invitation({ label: '   ' })).toThrow(InvitationLabelRequiredError);
    expect(() => invitation({ label: 'x'.repeat(61) })).toThrow(InvitationLabelRequiredError);
  });

  it('el nombre se normaliza, para que «Tía  Rosa» y «Tía Rosa» sean el mismo', () => {
    expect(invitation({ label: '  Tía   Rosa  ' }).label).toBe('Tía Rosa');
  });
});

describe('El código de la invitación', () => {
  it('son ocho caracteres del alfabeto que se dicta sin confusiones', () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const code = InvitationCode.generate();
      expect(code).toHaveLength(8);
      expect([...code].every((letter) => SHORT_CODE_ALPHABET.includes(letter))).toBe(true);
    }
  });

  it('no tiene 0, O, 1, I ni L, que son los que se confunden al dictarlos', () => {
    expect(SHORT_CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('acepta lo que la persona teclea en minúsculas y con espacios', () => {
    expect(InvitationCode.parse('  r7kq2mxh ')).toBe('R7KQ2MXH');
  });

  it('rechaza un código con una letra ambigua o con otra longitud', () => {
    expect(() => InvitationCode.parse('R7KQ2MX0')).toThrow(InvalidInvitationCodeError);
    expect(() => InvitationCode.parse('R7KQ2MX')).toThrow(InvalidInvitationCodeError);
  });
});
