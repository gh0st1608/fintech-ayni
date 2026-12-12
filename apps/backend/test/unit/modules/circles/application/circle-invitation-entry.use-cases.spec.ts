import {
  AcceptCircleInvitationUseCase,
  DeclineCircleInvitationUseCase,
  PreviewCircleInvitationUseCase,
} from '@src/modules/circles/application/use-cases/circle-invitation-entry.use-cases';
import { Circle, type Membership } from '@src/modules/circles/domain/entities/circle';
import {
  CircleInvitation,
  InvitationNotUsableError,
} from '@src/modules/circles/domain/entities/circle-invitation';
import { type TrustSettings } from '@src/modules/circles/domain/services/trust-policy';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { type CircleVisibility } from '@src/modules/circles/domain/value-objects/circle-visibility';
import { type JoinApplicant } from '@src/modules/circles/domain/services/join-eligibility';
import { type Principal } from '@src/shared/application/ports/access-token-verifier.port';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { NotFoundError, ValidationError } from '@src/shared/errors/app-error';

import { TestClock } from '@test/support/create-test-app';
import { InMemoryCircleInvitations } from '@test/support/in-memory-circle-invitations.repository';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import {
  assignmentResolver,
  createJoinCircleUseCase,
  ELIGIBLE,
  frozenPrice,
  historyWith,
  pricingResolver,
  TEST_PRICING,
  TEST_TERMS_VERSION,
  trustResolver,
} from '@test/support/join-circle.fixture';

/** 6.000 en 6 turnos desde junio de 2027: la junta de la familia de las maquetas de D17. */
const TERMS = CircleTerms.create({
  payout: Money.of(600_000, 'PEN'),
  months: 6,
  startsOn: Period.of(2027, 6),
});
const CIRCLE_ID = '11111111-1111-4111-8111-111111111111';
/** Quien abrió la junta e invitó. */
const CARLOS = 'carlos';
/** La persona invitada. */
const ROSA = 'rosa';
const OTHER = 'ana';
const CODE = 'R7KQ2MXH';
const NOW = new Date('2027-05-02T15:00:00Z');
/** El día que arranca la junta: la invitación todavía sirve y ya no hay dónde entrar. */
const START_DAY = new Date('2027-06-01T15:00:00Z');
const AFTER_START = new Date('2027-06-02T15:00:00Z');

const principal = (userId: string): Principal => ({ userId });

const membership = (userId: string, position: number): Membership => ({
  userId,
  position,
  idempotencyKey: `key-${userId}`,
  termsVersion: TEST_TERMS_VERSION,
  price: frozenPrice(TERMS, position),
});

function setUp(
  options: {
    visibility?: CircleVisibility;
    members?: Membership[];
    now?: Date;
    applicant?: JoinApplicant;
    trust?: TrustSettings;
    /** Sin invitación sembrada, para probar el código que no existe. */
    invitation?: Partial<Parameters<typeof CircleInvitation.restore>[0]> | null;
  } = {},
) {
  const now = options.now ?? NOW;
  const circles = new InMemoryCircleRepository();
  circles.add(
    Circle.restore({
      id: CIRCLE_ID,
      terms: TERMS,
      memberships: options.members ?? [membership(CARLOS, 1)],
      originatedBy: CARLOS,
      visibility: options.visibility ?? 'private',
    }),
  );
  const invitations = new InMemoryCircleInvitations();
  if (options.invitation !== null) {
    invitations.add(
      CircleInvitation.restore({
        id: '22222222-2222-4222-8222-222222222222',
        circleId: CIRCLE_ID,
        code: CODE,
        label: 'Rosa',
        invitedBy: CARLOS,
        createdAt: NOW,
        expiresOn: TERMS.startsOn,
        ...options.invitation,
      }),
    );
  }
  const assignment = assignmentResolver();
  const clock = new TestClock(now);
  const applicant = options.applicant ?? ELIGIBLE;
  const eligibility = { applicantFor: () => Promise.resolve(applicant) };
  const history = historyWith(1);
  const joinCircle = createJoinCircleUseCase(circles, {
    now,
    applicant,
    trust: options.trust,
  });
  return {
    circles,
    invitations,
    preview: new PreviewCircleInvitationUseCase(
      invitations,
      circles,
      assignment,
      pricingResolver(),
      eligibility,
      history,
      trustResolver(options.trust),
      clock,
    ),
    accept: new AcceptCircleInvitationUseCase(invitations, circles, assignment, joinCircle, clock),
    decline: new DeclineCircleInvitationUseCase(invitations, assignment, clock),
    joinCircle,
  };
}

const show = (preview: PreviewCircleInvitationUseCase, userId = ROSA) =>
  preview.execute({ code: CODE, principal: principal(userId) });

const enter = (
  accept: AcceptCircleInvitationUseCase,
  options: { userId?: string; position?: number; idempotencyKey?: string } = {},
) =>
  accept.execute({
    code: CODE,
    principal: principal(options.userId ?? ROSA),
    position: options.position ?? 3,
    idempotencyKey: options.idempotencyKey ?? 'rosa-entra-0001',
    termsVersion: TEST_TERMS_VERSION,
  });

const usable = (invitations: InMemoryCircleInvitations) =>
  invitations.all[0]!.isUsableOn(LocalDate.parse('2027-05-02'));

describe('Mirar la invitación antes de aceptar (COPAYNI-162)', () => {
  it('muestra las condiciones reales de la junta: su pozo, su duración y la fecha de cobro de cada turno', async () => {
    const { preview } = setUp();

    const result = await show(preview);

    expect(result.state).toBe('open');
    const offer = result.offer!;
    expect(offer.circleId).toBe(CIRCLE_ID);
    expect(offer.terms.payout).toEqual(Money.of(600_000, 'PEN'));
    expect(offer.terms.turns).toBe(6);
    // El turno concreto y su fecha de cobro, que es lo que cambia el valor de entrar (maqueta 4a).
    expect(offer.slots).toHaveLength(6);
    expect(offer.terms.payoutDateOf(6).toString()).toBe('2027-11-01');
    // Carlos tiene el primero: los otros cinco quedan libres.
    expect(offer.slots.filter((slot) => slot.available).map((slot) => slot.position)).toEqual([
      2, 3, 4, 5, 6,
    ]);
    // Las cuotas son las de la junta, no las de una cotización nueva.
    expect(offer.slots[2]!.installments).toEqual(TEST_PRICING.quote(TERMS, 3).installments);
  });

  it('la invitación nombra su junta: nunca empareja ni ofrece otra', async () => {
    const { preview } = setUp();

    const result = await show(preview);

    expect(result.offer!.match).toBe('exact');
    expect(result.offer!.requestedPayout).toBeNull();
  });

  it('mirarla no la consume: se puede mirar dos veces y sigue sirviendo', async () => {
    const { preview, invitations } = setUp();

    await show(preview);
    const second = await show(preview);

    expect(second.state).toBe('open');
    expect(usable(invitations)).toBe(true);
  });

  /*
   * Los cuatro motivos de la maqueta 4b, y sin condiciones: quien invitó anuló ese enlace para
   * cerrarle la puerta a esa persona, y enseñarle el pozo después la dejaría entreabierta.
   */
  it.each([
    ['anulada', { revokedAt: NOW }, 'revoked'],
    ['rechazada', { declinedAt: NOW }, 'declined'],
    ['usada por otro', { acceptedBy: OTHER, acceptedAt: NOW }, 'already_used'],
  ])('una invitación %s dice qué pasó y no muestra condiciones', async (_, outcome, state) => {
    const { preview } = setUp({ invitation: outcome });

    const result = await show(preview);

    expect(result.state).toBe(state);
    expect(result.offer).toBeNull();
    expect(result.memberOfCircleId).toBeNull();
  });

  it('una invitación vencida dice que venció', async () => {
    const { preview } = setUp({ now: AFTER_START });

    const result = await show(preview);

    expect(result.state).toBe('expired');
    expect(result.offer).toBeNull();
  });

  /*
   * Quien vuelve a abrir el enlace que ya usó es el caso más frecuente de todos. Decirle
   * «already_used» —la palabra que se reserva para el enlace que gastó otro— le haría creer que
   * se quedó fuera de la junta en la que está.
   */
  it('a quien ya entró con ella se le dice que está dentro, no que otro la usó', async () => {
    const { preview } = setUp({
      invitation: { acceptedBy: ROSA, acceptedAt: NOW },
      members: [membership(CARLOS, 1), membership(ROSA, 3)],
    });

    const result = await show(preview);

    expect(result.state).toBe('already_member');
    expect(result.memberOfCircleId).toBe(CIRCLE_ID);
    expect(result.offer).toBeNull();
  });

  it('sin turnos libres se dice, y no se empareja ni se crea ninguna junta', async () => {
    const { preview } = setUp({
      members: [1, 2, 3, 4, 5, 6].map((position) => membership(`m${position}`, position)),
    });

    const result = await show(preview);

    expect(result.state).toBe('full');
    expect(result.offer).toBeNull();
  });

  /* La invitación vence el día del arranque, así que este estado solo se ve ese día. */
  it('el día que la junta arranca ya no hay dónde entrar', async () => {
    const { preview } = setUp({ now: START_DAY });

    const result = await show(preview);

    expect(result.state).toBe('already_started');
    expect(result.offer).toBeNull();
  });

  /*
   * El criterio que COPAYNI-168 trasladó aquí (maqueta 4c): el requisito se dice **antes** de
   * aceptar. Las condiciones sí se muestran —la persona tiene que poder decidir si le merece la
   * pena verificar su identidad— y cada turno dice qué le falta.
   */
  it('a quien no tiene la identidad verificada se le dice antes de aceptar, en cada turno', async () => {
    const { preview } = setUp({ applicant: { ...ELIGIBLE, identityVerified: false } });

    const result = await show(preview);

    expect(result.state).toBe('open');
    expect(result.offer!.slots.map((slot) => slot.restriction)).toEqual(
      Array.from({ length: 6 }, () => 'identity_required'),
    );
  });

  /*
   * La decisión de COPAYNI-168 del 2026-12-12, vista desde la pantalla del invitado: dentro de
   * una junta privada los turnos intermedios no piden comprobante de ingresos. Sin esto, una
   * cuenta con solo identidad verificada vería un único turno tomable.
   */
  it('dentro de una privada no se le pide comprobante de ingresos a quien no lo tiene', async () => {
    const { preview } = setUp({
      applicant: { ...ELIGIBLE, incomeDeclared: false },
      trust: {
        fastestMinCompletedCircles: { public: 1, private: 0 },
        lowestFeesRequiresIncome: { public: true, private: false },
      },
    });

    const result = await show(preview);

    expect(result.offer!.slots.every((slot) => slot.restriction === null)).toBe(true);
  });

  it('un código que no existe no revela nada: no se encontró', async () => {
    const { preview } = setUp({ invitation: null });

    await expect(show(preview)).rejects.toThrow(NotFoundError);
  });

  it('un código que no tiene la forma de una invitación se rechaza antes de buscarlo', async () => {
    const { preview } = setUp();

    await expect(preview.execute({ code: 'no-vale', principal: principal(ROSA) })).rejects.toThrow(
      ValidationError,
    );
  });
});

describe('Entrar con la invitación (COPAYNI-162)', () => {
  it('entra a la junta con su precio congelado, y la invitación queda usada', async () => {
    const { accept, circles, invitations } = setUp();

    const result = await enter(accept);

    expect(result.circleId).toBe(CIRCLE_ID);
    expect(result.membership.position).toBe(3);
    expect(result.membership.price).toEqual(frozenPrice(TERMS, 3));
    expect((await circles.findById(CIRCLE_ID))!.isMember(ROSA)).toBe(true);
    const used = invitations.all[0]!;
    expect(used.acceptedBy).toBe(ROSA);
    expect(used.statusOn(LocalDate.parse('2027-05-02'))).toBe('accepted');
  });

  /*
   * La puerta que la historia abre, y la medida de que sigue cerrada para el resto: con el mismo
   * identificador y los mismos datos, quien no tiene invitación no existe para esa junta
   * (COPAYNI-164).
   */
  it('la misma unión por identificador sin invitación no encuentra la junta', async () => {
    const { joinCircle } = setUp();

    await expect(
      joinCircle.execute({
        userId: ROSA,
        circleId: CIRCLE_ID,
        intent: 'join',
        payoutAmount: 600_000,
        months: 6,
        position: 3,
        idempotencyKey: 'rosa-sin-invitacion',
        termsVersion: TEST_TERMS_VERSION,
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it('el reintento con la misma clave devuelve la unión ya hecha y no vuelve a consumirla', async () => {
    const { accept, invitations } = setUp();

    const first = await enter(accept);
    const retry = await enter(accept);

    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.membership.position).toBe(3);
    expect(invitations.all[0]!.acceptedBy).toBe(ROSA);
  });

  /* Lo peor que hace un reenvío es gastar un turno, y la segunda persona lo sabe. */
  it('la segunda persona con el mismo código se queda fuera', async () => {
    const { accept } = setUp();

    await enter(accept);

    await expect(
      enter(accept, { userId: OTHER, idempotencyKey: 'ana-entra-0001' }),
    ).rejects.toThrow(InvitationNotUsableError);
  });

  it.each([
    ['anulada', { revokedAt: NOW }, 'revoked'],
    ['rechazada', { declinedAt: NOW }, 'declined'],
  ])('una invitación %s no deja entrar, y dice por qué', async (_, outcome, reason) => {
    const { accept } = setUp({ invitation: outcome });

    await expect(enter(accept)).rejects.toMatchObject({
      code: 'INVITATION_NOT_USABLE',
      details: { reason },
    });
  });

  /*
   * El criterio de la historia: se me lleva a verificar la identidad y **la invitación sigue
   * válida al volver**. Consumir va antes de unirse para que un reenvío no meta a dos personas,
   * así que una unión que falla tiene que soltarla.
   */
  it('si la unión falla, la invitación vuelve a servir', async () => {
    const { accept, invitations } = setUp({
      applicant: { ...ELIGIBLE, identityVerified: false },
    });

    await expect(enter(accept)).rejects.toMatchObject({ code: 'NATIONAL_ID_REQUIRED' });

    expect(usable(invitations)).toBe(true);
    expect(invitations.all[0]!.acceptedBy).toBeNull();
  });

  it('si otro tomó el turno entre que lo vio y lo eligió, la invitación vuelve a servir', async () => {
    const { accept, invitations } = setUp({
      members: [membership(CARLOS, 1), membership(OTHER, 3)],
    });

    await expect(enter(accept, { position: 3 })).rejects.toMatchObject({ code: 'SLOT_TAKEN' });

    expect(usable(invitations)).toBe(true);
  });

  /* La invitación abre la puerta de esa junta, no la de las reglas del tipo de turno. */
  it('la invitación no exime la regla del tipo de turno', async () => {
    const { accept } = setUp({
      applicant: { ...ELIGIBLE, incomeDeclared: false },
      trust: {
        fastestMinCompletedCircles: { public: 1, private: 1 },
        lowestFeesRequiresIncome: { public: true, private: true },
      },
    });

    await expect(enter(accept, { position: 3 })).rejects.toMatchObject({
      code: 'SLOT_NOT_ALLOWED',
      details: { reason: 'income_required' },
    });
  });
});

describe('Rechazar la invitación (COPAYNI-162)', () => {
  it('rechazarla la deja sin servir, y quien invitó lo ve con su nombre y la fecha', async () => {
    const { decline, invitations } = setUp();

    await decline.execute({ code: CODE, principal: principal(ROSA) });

    const declined = invitations.all[0]!;
    expect(declined.statusOn(LocalDate.parse('2027-05-02'))).toBe('declined');
    expect(declined.label).toBe('Rosa');
    expect(declined.declinedAt).toEqual(NOW);
  });

  /* «No queda nada registrado contra mí»: se guarda cuándo, no quién. */
  it('no guarda quién rechazó', async () => {
    const { decline, invitations } = setUp();

    await decline.execute({ code: CODE, principal: principal(ROSA) });

    expect(invitations.all[0]!.acceptedBy).toBeNull();
    expect(JSON.stringify(invitations.all[0]!)).not.toContain(ROSA);
  });

  it('rechazada ya no deja entrar ni volver a rechazar', async () => {
    const { decline, accept } = setUp();

    await decline.execute({ code: CODE, principal: principal(ROSA) });

    await expect(decline.execute({ code: CODE, principal: principal(ROSA) })).rejects.toThrow(
      InvitationNotUsableError,
    );
    await expect(enter(accept)).rejects.toThrow(InvitationNotUsableError);
  });

  it('no se rechaza una con la que alguien ya entró: sacarlo es otra operación', async () => {
    const { decline } = setUp({ invitation: { acceptedBy: ROSA, acceptedAt: NOW } });

    await expect(decline.execute({ code: CODE, principal: principal(ROSA) })).rejects.toMatchObject(
      { code: 'INVITATION_NOT_USABLE', details: { reason: 'already_used' } },
    );
  });

  it('un código que no existe no se puede rechazar', async () => {
    const { decline } = setUp({ invitation: null });

    await expect(decline.execute({ code: CODE, principal: principal(ROSA) })).rejects.toThrow(
      NotFoundError,
    );
  });
});
