import { Money } from '@/domain/shared/value-objects/Money';
import { myCircle } from '@test/fakes/myCircles';

import {
  INVITATION_LABEL_MAX_LENGTH,
  InvalidInvitationCodeError,
  InvitationLabelRequiredError,
  invitationCodeFromLink,
  moreInvitationsThanTurns,
  parseInvitationCode,
  parseInvitationLabel,
} from './CircleInvitation';
import {
  IncompleteJoinDraftError,
  JoinCircleDraft,
  joinRequestFingerprint,
} from './JoinCircleDraft';
import { availablePayoutRange, type JoinConfig } from './JoinConfig';
import { installmentFor } from './MyCircle';
import {
  InstallmentOption,
  InvalidInstallmentOptionError,
} from './value-objects/InstallmentOption';
import { InvalidPayoutRangeError, PayoutRange } from './value-objects/PayoutRange';
import { InvalidSlotError, Slot } from './value-objects/Slot';

const pen = (major: number) => Money.fromMajor(major, 'PEN');
const range = () => PayoutRange.create({ min: pen(3000), max: pen(120000), step: pen(500) });

describe('PayoutRange', () => {
  it('ajusta el máximo al último salto alcanzable desde el mínimo', () => {
    const odd = PayoutRange.create({ min: pen(3000), max: pen(4200), step: pen(500) });
    expect(odd.max.equals(pen(4000))).toBe(true);
  });

  it.each([
    [{ min: pen(3000), max: pen(1000), step: pen(500) }],
    [{ min: pen(0), max: pen(1000), step: pen(500) }],
    [{ min: pen(3000), max: pen(6000), step: pen(0) }],
    [{ min: pen(3000), max: Money.fromMajor(6000, 'USD'), step: pen(500) }],
  ])('rechaza rangos inválidos', (input) => {
    expect(() => PayoutRange.create(input)).toThrow(InvalidPayoutRangeError);
  });

  it('clamp lleva cualquier monto al salto más cercano dentro del rango', () => {
    expect(range().clamp(pen(3740).amount).equals(pen(3500))).toBe(true);
    expect(range().clamp(pen(3760).amount).equals(pen(4000))).toBe(true);
    expect(range().clamp(0).equals(pen(3000))).toBe(true);
    expect(range().clamp(pen(999999).amount).equals(pen(120000))).toBe(true);
  });

  it('isValid exige moneda, límites y salto', () => {
    expect(range().isValid(pen(3500))).toBe(true);
    expect(range().isValid(pen(3600))).toBe(false);
    expect(range().isValid(pen(2500))).toBe(false);
    expect(range().isValid(Money.fromMajor(3500, 'USD'))).toBe(false);
  });

  it('capTo limita el máximo al límite del usuario, o null si no alcanza el mínimo', () => {
    expect(range().capTo(pen(10250))?.max.equals(pen(10000))).toBe(true);
    expect(range().capTo(pen(500000))?.max.equals(pen(120000))).toBe(true);
    expect(range().capTo(pen(2000))).toBeNull();
    expect(() => range().capTo(Money.fromMajor(10000, 'USD'))).toThrow(InvalidPayoutRangeError);
  });
});

describe('availablePayoutRange', () => {
  const config = (userPayoutLimit?: Money): JoinConfig => ({
    payoutRange: range(),
    userPayoutLimit,
    savingProgramMax: pen(1000000),
    currencies: [{ code: 'PEN', official: true, rateToOfficial: '1' }],
    cadences: [{ id: 'monthly', unit: 'Mes', turnDays: 30, default: true }],
    termsVersion: '2026-11',
  });

  it('sin límite del usuario devuelve el rango general', () => {
    expect(availablePayoutRange(config())?.max.equals(pen(120000))).toBe(true);
  });

  it('con límite devuelve el rango recortado', () => {
    expect(availablePayoutRange(config(pen(20000)))?.max.equals(pen(20000))).toBe(true);
  });
});

describe('InstallmentOption', () => {
  it('por defecto está dentro del límite mensual', () => {
    const option = InstallmentOption.create({ months: 6, installment: pen(5000) });
    expect(option.withinMonthlyLimit).toBe(true);
  });

  it.each([
    [{ months: 0, installment: pen(5000) }],
    [{ months: 1.5, installment: pen(5000) }],
    [{ months: 6, installment: pen(0) }],
  ])('rechaza combinaciones inválidas', (input) => {
    expect(() => InstallmentOption.create(input)).toThrow(InvalidInstallmentOptionError);
  });

  it('sameAs compara meses y cuota, no la disponibilidad', () => {
    const option = InstallmentOption.create({ months: 6, installment: pen(5000) });
    const blocked = InstallmentOption.create({
      months: 6,
      installment: pen(5000),
      withinMonthlyLimit: false,
    });
    expect(option.sameAs(blocked)).toBe(true);
    expect(option.sameAs(InstallmentOption.create({ months: 6, installment: pen(4000) }))).toBe(
      false,
    );
  });
});

describe('JoinCircleDraft', () => {
  const sixMonths = InstallmentOption.create({ months: 6, installment: pen(1000) });

  it('es inmutable: cada paso devuelve un borrador nuevo', () => {
    const empty = JoinCircleDraft.empty();
    const withAmount = empty.withPayoutAmount(pen(6000));
    expect(empty.payoutAmount).toBeNull();
    expect(withAmount.payoutAmount?.equals(pen(6000))).toBe(true);
  });

  it('exige el monto antes de la cuota', () => {
    expect(() => JoinCircleDraft.empty().withInstallment(sixMonths)).toThrow(
      IncompleteJoinDraftError,
    );
  });

  it('exige monto y cuota antes del turno', () => {
    const slot = Slot.create({
      position: 1,
      payoutPeriod: '2026-11',
      type: 'fastestPayout',
      fee: pen(100),
      discount: pen(0),
      available: true,
    });
    expect(() => JoinCircleDraft.empty().withPayoutAmount(pen(6000)).withSlot(slot)).toThrow(
      IncompleteJoinDraftError,
    );
    const draft = JoinCircleDraft.empty()
      .withPayoutAmount(pen(6000))
      .withInstallment(sixMonths)
      .withSlot(slot);
    expect(draft.slot).toBe(slot);
    // Otra cuota descarta el turno; la misma lo conserva.
    expect(draft.withInstallment(sixMonths).slot).toBe(slot);
    const tenMonths = InstallmentOption.create({ months: 10, installment: pen(600) });
    expect(draft.withInstallment(tenMonths).slot).toBeNull();
    expect(draft.withPayoutAmount(pen(7000)).slot).toBeNull();
  });

  it('el método de cobro va después del turno y se conserva al cambiar los pasos previos', () => {
    const slot = Slot.create({
      position: 2,
      payoutPeriod: '2026-12',
      type: 'fastestPayout',
      fee: pen(50),
      discount: pen(0),
      available: true,
    });
    const withInstallment = JoinCircleDraft.empty()
      .withPayoutAmount(pen(6000))
      .withInstallment(sixMonths);
    expect(() => withInstallment.withPayoutMethod('bankAccount')).toThrow(IncompleteJoinDraftError);

    const complete = withInstallment.withSlot(slot).withPayoutMethod('bankAccount');
    expect(complete.payoutMethod).toBe('bankAccount');
    expect(complete.isComplete()).toBe(true);
    expect(withInstallment.isComplete()).toBe(false);
    // Es una preferencia del usuario: no depende del monto, la cuota ni el turno.
    const otherAmount = complete.withPayoutAmount(pen(7000));
    expect(otherAmount.payoutMethod).toBe('bankAccount');
    expect(otherAmount.isComplete()).toBe(false);
  });

  it('el pedido de unión sale del borrador completo, con el círculo del slot', () => {
    const slot = Slot.create({
      position: 3,
      payoutPeriod: '2027-01',
      type: 'lowestFees',
      fee: pen(0),
      discount: pen(0),
      available: true,
      circleId: 'c-1',
    });
    const incomplete = JoinCircleDraft.empty()
      .withPayoutAmount(pen(6000))
      .withInstallment(sixMonths)
      .withSlot(slot);
    expect(() => incomplete.joinRequest()).toThrow(IncompleteJoinDraftError);

    const request = incomplete.withPayoutMethod('bankAccount').joinRequest();
    // La cadencia viaja en el pedido: la mensual mientras no se elija otra (COPAYNI-116).
    expect(request).toEqual({
      circleId: 'c-1',
      payout: pen(6000),
      months: 6,
      position: 3,
      cadence: 'monthly',
    });
    // La cadencia entra en la huella: el mismo monto y turno en otra frecuencia es otra unión.
    expect(joinRequestFingerprint(request)).toBe('c-1|PEN|600000|6|3|monthly|public');
    expect(joinRequestFingerprint({ ...request, circleId: null })).toBe(
      'new|PEN|600000|6|3|monthly|public',
    );
    expect(joinRequestFingerprint({ ...request, cadence: 'weekly' })).toBe(
      'c-1|PEN|600000|6|3|weekly|public',
    );
    // Y la visibilidad: la misma cesta en privada es otra junta, no la unión pública ya hecha.
    expect(joinRequestFingerprint({ ...request, circleId: null, visibility: 'private' })).toBe(
      'new|PEN|600000|6|3|monthly|private',
    );
  });

  it('una junta privada se pide como nueva, y declara con qué intención (COPAYNI-161)', () => {
    const slot = Slot.create({
      position: 2,
      payoutPeriod: '2027-01',
      type: 'lowestFees',
      fee: pen(0),
      discount: pen(0),
      available: true,
      // El slot viene de una cotización emparejada; en privada ese círculo no se usa.
      circleId: 'c-1',
    });
    const request = JoinCircleDraft.empty()
      .withVisibility('private')
      .withPayoutAmount(pen(6000))
      .withInstallment(sixMonths)
      .withSlot(slot)
      .withPayoutMethod('bankAccount')
      .joinRequest();

    expect(request).toEqual({
      // Nueva siempre: la privada no se empareja con ninguna junta existente.
      circleId: null,
      payout: pen(6000),
      months: 6,
      position: 2,
      cadence: 'monthly',
      intent: 'originate',
      visibility: 'private',
    });
  });

  it('elegir con quién se ahorra descarta la cuota y el turno (COPAYNI-161)', () => {
    const draft = JoinCircleDraft.empty().withPayoutAmount(pen(6000)).withInstallment(sixMonths);
    const toPrivate = draft.withVisibility('private');
    // El monto se conserva —la cesta es la misma—, pero la cuota y el turno se recotizan.
    expect(toPrivate.payoutAmount).toEqual(pen(6000));
    expect(toPrivate.installment).toBeNull();
    expect(toPrivate.visibility).toBe('private');
    // Repetir la misma elección no descarta nada: no cambió con quién se ahorra.
    expect(draft.withVisibility('public')).toBe(draft);
  });

  it('en privada no se manda ningún círculo a la cotización (COPAYNI-161)', () => {
    // Un recomendado llega del pool y es público: pasar a privada lo suelta.
    const recommended = JoinCircleDraft.forTarget(pen(6000), { circleId: 'c-1', months: 6 });
    expect(recommended.visibility).toBe('public');
    expect(recommended.withInstallment(sixMonths).slotsCircleId()).toBe('c-1');

    const toPrivate = recommended.withVisibility('private');
    expect(toPrivate.target).toBeNull();
    expect(toPrivate.withPayoutAmount(pen(6000)).withInstallment(sixMonths).slotsCircleId()).toBe(
      null,
    );
  });

  it('cambiar el monto descarta la cuota; repetir el mismo la conserva', () => {
    const draft = JoinCircleDraft.empty().withPayoutAmount(pen(6000)).withInstallment(sixMonths);
    expect(draft.withPayoutAmount(pen(6000)).installment).toBe(sixMonths);
    expect(draft.withPayoutAmount(pen(6500)).installment).toBeNull();
  });
});

describe('Slot', () => {
  const base = {
    position: 3,
    payoutPeriod: '2027-01',
    type: 'lowestFees' as const,
    fee: pen(0),
    discount: pen(0),
    available: true,
  };

  it('expone el primer día del mes de cobro', () => {
    const date = Slot.create(base).payoutDate;
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2027, 0, 1]);
  });

  it('sin círculo es un slot de un círculo nuevo', () => {
    expect(Slot.create(base).circleId).toBeNull();
    expect(Slot.create({ ...base, circleId: 'c-1' }).circleId).toBe('c-1');
  });

  it.each([
    [{ ...base, position: 0 }],
    [{ ...base, payoutPeriod: '2027-13' }],
    [{ ...base, payoutPeriod: '01/2027' }],
    [{ ...base, fee: pen(-1) }],
    [{ ...base, discount: Money.fromMajor(1, 'USD') }],
  ])('rechaza slots inválidos', (input) => {
    expect(() => Slot.create(input)).toThrow(InvalidSlotError);
  });
});

describe('installmentFor', () => {
  const circle = myCircle({
    startsOn: '2026-11',
    installments: [pen(5_600), pen(5_600), pen(5_000)],
  });

  it('da la cuota del mes, la primera antes del inicio y la última al terminar', () => {
    expect(installmentFor(circle, '2026-12').equals(pen(5_600))).toBe(true);
    expect(installmentFor(circle, '2027-01').equals(pen(5_000))).toBe(true);
    expect(installmentFor(circle, '2026-03').equals(pen(5_600))).toBe(true);
    expect(installmentFor(circle, '2028-01').equals(pen(5_000))).toBe(true);
  });
});

describe('CircleInvitation (COPAYNI-161)', () => {
  it('normaliza el nombre igual que el backend', () => {
    expect(parseInvitationLabel('  Tía   Rosa  ')).toBe('Tía Rosa');
    expect(parseInvitationLabel('a'.repeat(INVITATION_LABEL_MAX_LENGTH))).toHaveLength(
      INVITATION_LABEL_MAX_LENGTH,
    );
  });

  it('un nombre vacío o demasiado largo no sale de la app', () => {
    // Se comprueba aquí para no mandar lo que el backend rechazaría con un 422.
    expect(() => parseInvitationLabel('   ')).toThrow(InvitationLabelRequiredError);
    expect(() => parseInvitationLabel('a'.repeat(INVITATION_LABEL_MAX_LENGTH + 1))).toThrow(
      InvitationLabelRequiredError,
    );
  });

  it('advierte cuando las invitaciones vivas pasan de los turnos libres', () => {
    const counts = (freeTurns: number, pending: number) => ({
      invitations: [],
      freeTurns,
      pending,
    });
    expect(moreInvitationsThanTurns(counts(2, 2))).toBe(false);
    expect(moreInvitationsThanTurns(counts(1, 2))).toBe(true);
    // Sin turnos libres, cualquier invitación viva sobra; sin invitaciones, no hay nada que avisar.
    expect(moreInvitationsThanTurns(counts(0, 1))).toBe(true);
    expect(moreInvitationsThanTurns(counts(0, 0))).toBe(false);
  });
});

describe('El código de una invitación (COPAYNI-162)', () => {
  it('se normaliza como lo escribe quien lo recibió dictado', () => {
    // Espacios, guiones y minúsculas: así se teclea un código que se dicta por teléfono.
    expect(parseInvitationCode(' ayna-2345 ')).toBe('AYNA2345');
    expect(parseInvitationCode('AYNA 2345')).toBe('AYNA2345');
  });

  it('no se adivina una letra que no está en el alfabeto', () => {
    /*
     * Una O por un cero, o una I por un uno: corregirlo sería adivinar, y el código adivinado
     * podría ser el de la junta de otra persona.
     */
    for (const wrong of ['AYNAO345', 'AYNA1345', 'AYNAL345', 'AYNA234', 'AYNA23456']) {
      expect(() => parseInvitationCode(wrong)).toThrow(InvalidInvitationCodeError);
    }
  });

  it('un enlace con un código roto no rompe la navegación: devuelve nulo', () => {
    expect(invitationCodeFromLink('ayna2345')).toBe('AYNA2345');
    // expo-router entrega los parámetros repetidos como lista: se toma el primero.
    expect(invitationCodeFromLink(['ayna2345', 'otro'])).toBe('AYNA2345');
    expect(invitationCodeFromLink('AYNAO345')).toBeNull();
    expect(invitationCodeFromLink(undefined)).toBeNull();
  });
});
