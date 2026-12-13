import {
  CIRCLE_INVITATIONS,
  type CircleInvitationsPort,
} from '@src/modules/circles/application/ports/circle-invitations.port';
import { CIRCLE_REPOSITORY } from '@src/modules/circles/application/ports/circle-repository.port';
import {
  CircleNotPrivateError,
  IssueCircleInvitationUseCase,
  ListCircleInvitationsUseCase,
  RevokeCircleInvitationUseCase,
} from '@src/modules/circles/application/use-cases/circle-invitations.use-cases';
import { Circle, type Membership } from '@src/modules/circles/domain/entities/circle';
import { CircleInvitation } from '@src/modules/circles/domain/entities/circle-invitation';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { type CircleVisibility } from '@src/modules/circles/domain/value-objects/circle-visibility';
import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  CIRCLE_INVITATION_SETTINGS_RESOLVER,
} from '@src/modules/parameters/application/circle-offer-resolvers';
import { CLOCK } from '@src/shared/application/ports/clock.port';
import { Money } from '@src/shared/domain/value-objects/money';
import { Period } from '@src/shared/domain/value-objects/period';
import { ForbiddenError, NotFoundError } from '@src/shared/errors/app-error';
import { Test } from '@nestjs/testing';

import { InMemoryCircleInvitations } from '@test/support/in-memory-circle-invitations.repository';
import { InMemoryCircleRepository } from '@test/support/in-memory-circle.repository';
import { TestClock } from '@test/support/create-test-app';
import { assignmentResolver } from '@test/support/join-circle.fixture';

/** 6.000 en 6 turnos desde junio de 2027: la junta de la familia de las maquetas de D17. */
const TERMS = CircleTerms.create({
  payout: Money.of(600_000, 'PEN'),
  months: 6,
  startsOn: Period.of(2027, 6),
});
const CIRCLE_ID = '11111111-1111-4111-8111-111111111111';
const CARLOS = 'carlos';
const NOW = new Date('2027-05-02T15:00:00Z');
const LINK_BASE = 'ayni://junta';

const membership = (userId: string, position: number): Membership => ({
  userId,
  position,
  idempotencyKey: `key-${userId}`,
  termsVersion: '2027-05',
});

async function setUp(
  options: {
    visibility?: CircleVisibility;
    originatedBy?: string | null;
    members?: Membership[];
    now?: Date;
  } = {},
) {
  const circles = new InMemoryCircleRepository();
  circles.add(
    Circle.restore({
      id: CIRCLE_ID,
      terms: TERMS,
      memberships: options.members ?? [membership(CARLOS, 1)],
      originatedBy: options.originatedBy === undefined ? CARLOS : options.originatedBy,
      visibility: options.visibility ?? 'private',
    }),
  );
  const invitations = new InMemoryCircleInvitations();
  const moduleRef = await Test.createTestingModule({
    providers: [
      IssueCircleInvitationUseCase,
      ListCircleInvitationsUseCase,
      RevokeCircleInvitationUseCase,
      { provide: CIRCLE_REPOSITORY, useValue: circles },
      { provide: CIRCLE_INVITATIONS, useValue: invitations },
      { provide: CIRCLE_ASSIGNMENT_RESOLVER, useValue: assignmentResolver() },
      {
        provide: CIRCLE_INVITATION_SETTINGS_RESOLVER,
        useValue: { current: () => Promise.resolve({ linkBaseUrl: LINK_BASE }) },
      },
      { provide: CLOCK, useValue: new TestClock(options.now ?? NOW) },
    ],
  }).compile();
  return {
    circles,
    invitations,
    issue: moduleRef.get(IssueCircleInvitationUseCase),
    list: moduleRef.get(ListCircleInvitationsUseCase),
    revoke: moduleRef.get(RevokeCircleInvitationUseCase),
  };
}

describe('Invitar a una junta privada (COPAYNI-161)', () => {
  it('quien la abrió emite una invitación y obtiene un enlace que puede compartir', async () => {
    const { issue } = await setUp();

    const result = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Hermano' });

    expect(result.invitation.label).toBe('Hermano');
    expect(result.invitation.status).toBe('pending');
    expect(result.invitation.code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    expect(result.invitation.link).toBe(`${LINK_BASE}?code=${result.invitation.code}`);
  });

  /* D17, decisión 6: la fecha ya existe en el dominio, así que no hay plazo que inventar. */
  it('la invitación vence el día que empieza la junta', async () => {
    const { issue } = await setUp();

    const result = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Mamá' });

    expect(result.invitation.expiresOn).toBe(TERMS.startsOn.toString());
  });

  it('una invitación por persona: dos nombres son dos códigos distintos', async () => {
    const { issue, invitations } = await setUp();

    const first = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Mamá' });
    const second = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Hermano' });

    expect(first.invitation.code).not.toBe(second.invitation.code);
    expect(invitations.all).toHaveLength(2);
  });

  /*
   * D17, decisión 5. Quien invita sabe que dos de sus cinco no van a contestar, y bloquearlo le
   * obligaría a adivinar cuáles. La respuesta trae con qué advertirlo.
   */
  it('se pueden emitir más invitaciones que turnos libres, y la respuesta lo deja ver', async () => {
    const { issue } = await setUp();

    let last = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'uno' });
    for (const label of ['dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete']) {
      last = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label });
    }

    expect(last.freeTurns).toBe(5);
    expect(last.pending).toBe(7);
  });

  it('no se invita a una junta pública: ahí entra cualquiera sin invitación', async () => {
    const { issue } = await setUp({ visibility: 'public' });

    await expect(
      issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Mamá' }),
    ).rejects.toThrow(CircleNotPrivateError);
  });

  it('no se invita a una junta que ya empezó: la invitación nacería vencida', async () => {
    const { issue } = await setUp({ now: new Date('2027-06-02T15:00:00Z') });

    await expect(
      issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Mamá' }),
    ).rejects.toThrow(expect.objectContaining({ code: 'INVITATION_NOT_USABLE' }));
  });
});

describe('Solo quien abrió la junta invita (decisión de negocio del 2026-12-02)', () => {
  it('un miembro que no la abrió no puede invitar, y se le dice por qué', async () => {
    const { issue } = await setUp({ members: [membership(CARLOS, 1), membership('mamá', 2)] });

    await expect(
      issue.execute({ circleId: CIRCLE_ID, userId: 'mamá', label: 'Tía Rosa' }),
    ).rejects.toThrow(
      expect.objectContaining({ code: 'NOT_CIRCLE_ORIGINATOR', kind: 'forbidden' }),
    );
  });

  it('un miembro que no la abrió tampoco ve el estado de las invitaciones', async () => {
    const { list } = await setUp({ members: [membership(CARLOS, 1), membership('mamá', 2)] });

    await expect(list.execute({ circleId: CIRCLE_ID, userId: 'mamá' })).rejects.toThrow(
      ForbiddenError,
    );
  });

  /*
   * COPAYNI-164: a quien no está dentro no se le confirma siquiera que la junta existe. Decirle
   * «no eres el originador» ya sería decirle que acertó con el identificador.
   */
  it('quien no es miembro recibe el mismo error que si la junta no existiera', async () => {
    const { issue, list, revoke } = await setUp();
    const extraña = { circleId: CIRCLE_ID, userId: 'desconocida' };

    await expect(issue.execute({ ...extraña, label: 'yo' })).rejects.toThrow(
      expect.objectContaining({ code: 'CIRCLE_NOT_FOUND', kind: 'not_found' }),
    );
    await expect(list.execute(extraña)).rejects.toThrow(NotFoundError);
    await expect(revoke.execute({ ...extraña, invitationId: 'x' })).rejects.toThrow(NotFoundError);
  });
});

describe('Ver quién aceptó y quién falta, y anular', () => {
  it('lista las invitaciones con su estado, de la más reciente a la más antigua', async () => {
    const { list, invitations } = await setUp();
    /*
     * Con fechas distintas a propósito: el orden lo da `created_at`, y dos invitaciones emitidas
     * en el mismo instante no tienen un orden que prometer. El reloj de prueba está congelado,
     * así que emitirlas por el caso de uso las dejaría empatadas y la prueba pasaría o fallaría
     * según el orden de inserción, que no es lo que se quiere comprobar.
     */
    const base = {
      circleId: CIRCLE_ID,
      invitedBy: CARLOS,
      expiresOn: TERMS.startsOn,
    };
    invitations.add(
      CircleInvitation.issue({
        ...base,
        id: 'inv-mama',
        code: 'MAMAMAMA',
        label: 'Mamá',
        createdAt: new Date('2027-05-01T10:00:00Z'),
      }),
    );
    invitations.add(
      CircleInvitation.issue({
        ...base,
        id: 'inv-hermano',
        code: 'HERMANOS',
        label: 'Hermano',
        createdAt: new Date('2027-05-02T10:00:00Z'),
      }).accept('hermano', NOW, TERMS.startsOn),
    );

    const view = await list.execute({ circleId: CIRCLE_ID, userId: CARLOS });

    expect(view.invitations.map((one) => [one.label, one.status])).toEqual([
      ['Hermano', 'accepted'],
      ['Mamá', 'pending'],
    ]);
    expect(view.pending).toBe(1);
    expect(view.freeTurns).toBe(5);
  });

  it('anular una invitación la deja sin servir', async () => {
    const { issue, revoke, invitations } = await setUp();
    const mamá = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Mamá' });

    await revoke.execute({
      circleId: CIRCLE_ID,
      userId: CARLOS,
      invitationId: mamá.invitation.id,
    });

    const stored = await invitations.byId(CIRCLE_ID, mamá.invitation.id);
    expect(stored!.isUsableOn(TERMS.startsOn)).toBe(false);
    expect(stored!.statusOn(TERMS.startsOn)).toBe('revoked');
  });

  it('no se anula una que alguien ya usó', async () => {
    const { issue, revoke, invitations } = await setUp();
    const hermano = await issue.execute({
      circleId: CIRCLE_ID,
      userId: CARLOS,
      label: 'Hermano',
    });
    invitations.add(
      (await invitations.byId(CIRCLE_ID, hermano.invitation.id))!.accept(
        'hermano',
        NOW,
        TERMS.startsOn,
      ),
    );

    await expect(
      revoke.execute({
        circleId: CIRCLE_ID,
        userId: CARLOS,
        invitationId: hermano.invitation.id,
      }),
    ).rejects.toThrow(expect.objectContaining({ code: 'INVITATION_NOT_USABLE' }));
  });

  it('una invitación de otra junta no se anula desde esta', async () => {
    const { revoke, invitations } = await setUp();
    invitations.add(
      CircleInvitation.issue({
        id: 'de-otra',
        circleId: 'otra-junta',
        code: 'AAAAAAAA',
        label: 'Ajena',
        invitedBy: CARLOS,
        createdAt: NOW,
        expiresOn: TERMS.startsOn,
      }),
    );

    await expect(
      revoke.execute({ circleId: CIRCLE_ID, userId: CARLOS, invitationId: 'de-otra' }),
    ).rejects.toThrow(expect.objectContaining({ code: 'INVITATION_NOT_FOUND' }));
  });

  /*
   * La carrera que el `UPDATE … WHERE` cierra: entre que el caso de uso lee la invitación y la
   * escribe, el invitado acepta. Sin la escritura condicional, anular pisaría esa aceptación y
   * dejaría a alguien dentro de la junta con su invitación marcada como anulada.
   */
  it('si el invitado acepta entre la lectura y la escritura, no se anula', async () => {
    const { issue, revoke, invitations } = await setUp();
    const mamá = await issue.execute({ circleId: CIRCLE_ID, userId: CARLOS, label: 'Mamá' });
    const port = invitations as CircleInvitationsPort;
    jest.spyOn(port, 'revoke').mockResolvedValueOnce(false);

    await expect(
      revoke.execute({ circleId: CIRCLE_ID, userId: CARLOS, invitationId: mamá.invitation.id }),
    ).rejects.toThrow(expect.objectContaining({ code: 'INVITATION_NOT_USABLE' }));
  });
});
