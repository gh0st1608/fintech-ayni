import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { ForbiddenError, NotFoundError } from '../../../../shared/errors/app-error';
import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  CIRCLE_INVITATION_SETTINGS_RESOLVER,
  type CircleAssignmentResolverPort,
  type CircleInvitationSettingsResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';
import { type Circle } from '../../domain/entities/circle';
import {
  CircleInvitation,
  InvitationNotUsableError,
  type InvitationStatus,
} from '../../domain/entities/circle-invitation';
import { InvitationCode } from '../../domain/value-objects/invitation-code';
import {
  CIRCLE_INVITATIONS,
  type CircleInvitationsPort,
  InvitationCodeTakenError,
} from '../ports/circle-invitations.port';
import { CIRCLE_REPOSITORY, type CircleRepositoryPort } from '../ports/circle-repository.port';

/**
 * Cuántas veces se reintenta con un código nuevo si el índice único rechaza el primero.
 *
 * Tres y no uno porque el reintento es barato y la colisión es independiente en cada intento;
 * tres y no treinta porque si fallan tres seguidas el problema no es el azar, es el generador o
 * la tabla, y seguir intentándolo solo retrasaría el error que hay que ver.
 */
const CODE_ATTEMPTS = 3;

/** Una invitación con lo que la pantalla de quien invitó necesita saber de ella. */
export interface InvitationView {
  id: string;
  code: string;
  label: string;
  status: InvitationStatus;
  createdAt: Date;
  expiresOn: string;
  /** El enlace que se comparte. Lleva el código, que también se puede dictar. */
  link: string;
}

export interface CircleInvitationsView {
  invitations: InvitationView[];
  /** Turnos que todavía no tiene nadie. */
  freeTurns: number;
  /** Invitaciones vivas: ni usadas, ni anuladas, ni vencidas. */
  pending: number;
}

/**
 * La junta que quien pide tiene derecho a gestionar, o el error que corresponde.
 *
 * Dos errores distintos a propósito. Quien no es miembro recibe el mismo `NOT_FOUND` que si la
 * junta no existiera, igual que en COPAYNI-164: decirle «no eres el originador» ya le confirmaría
 * que esa junta existe, que es la mitad de lo que una junta familiar oculta. Quien sí es miembro
 * ya sabe que existe —está dentro—, así que a él se le dice la verdad: invitar es solo de quien
 * la abrió (decisión de negocio del 2026-12-02).
 */
async function manageableCircle(
  circles: CircleRepositoryPort,
  circleId: string,
  userId: string,
): Promise<Circle> {
  const circle = await circles.findById(circleId);
  if (!circle || !circle.isReachableBy(userId)) {
    throw new NotFoundError('No se encontró la junta', 'CIRCLE_NOT_FOUND');
  }
  if (circle.originatedBy !== userId) {
    throw new ForbiddenError('Solo quien abrió la junta puede invitar', 'NOT_CIRCLE_ORIGINATOR');
  }
  return circle;
}

function viewOf(
  invitation: CircleInvitation,
  today: LocalDate,
  linkBaseUrl: string,
): InvitationView {
  return {
    id: invitation.id,
    code: invitation.code,
    label: invitation.label,
    status: invitation.statusOn(today),
    createdAt: invitation.createdAt,
    expiresOn: invitation.expiresOn.toString(),
    link: `${linkBaseUrl}?code=${invitation.code}`,
  };
}

export class CircleNotPrivateError extends ForbiddenError {
  constructor() {
    super('Solo se invita a una junta privada', 'CIRCLE_NOT_PRIVATE');
  }
}

/**
 * Emite una invitación a una junta privada (COPAYNI-161).
 *
 * **No** impide emitir más invitaciones que turnos libres, y eso es una decisión, no un olvido
 * (D17, decisión 5): quien invita sabe que dos de sus cinco no van a contestar, y bloquearlo le
 * obligaría a adivinar quién sí. La respuesta devuelve los turnos libres y las invitaciones vivas
 * para que la pantalla lo advierta —«entran los primeros que acepten»— en vez de prohibirlo.
 */
@Injectable()
export class IssueCircleInvitationUseCase {
  constructor(
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(CIRCLE_INVITATIONS) private readonly invitations: CircleInvitationsPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER) private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CIRCLE_INVITATION_SETTINGS_RESOLVER)
    private readonly settings: CircleInvitationSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: {
    circleId: string;
    userId: string;
    label: string;
  }): Promise<{ invitation: InvitationView; freeTurns: number; pending: number }> {
    const [circle, { timeZone }, { linkBaseUrl }] = await Promise.all([
      manageableCircle(this.circles, command.circleId, command.userId),
      this.assignment.current(),
      this.settings.current(),
    ]);
    if (circle.visibility !== 'private') throw new CircleNotPrivateError();

    const now = this.clock.now();
    const today = LocalDate.fromDate(now, timeZone);
    /*
     * Vence cuando la junta empieza (D17, decisión 6). La fecha ya existe en el dominio, así que
     * no hay un plazo que inventar ni que configurar, y además es la única que no deja un hueco:
     * un plazo más largo dejaría aceptar una invitación a una junta que ya está aportando.
     */
    const expiresOn = circle.terms.startsOn;
    if (today.isAfter(expiresOn)) throw new InvitationNotUsableError('expired');

    const invitation = await this.issueWithUniqueCode(circle.id, command, now, expiresOn);
    const all = await this.invitations.ofCircle(circle.id);
    return {
      invitation: viewOf(invitation, today, linkBaseUrl),
      freeTurns: circle.availablePositions().length,
      pending: all.filter((one) => one.isUsableOn(today)).length,
    };
  }

  private async issueWithUniqueCode(
    circleId: string,
    command: { userId: string; label: string },
    now: Date,
    expiresOn: LocalDate,
  ): Promise<CircleInvitation> {
    let lastError: unknown;
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      const invitation = CircleInvitation.issue({
        id: randomUUID(),
        circleId,
        code: InvitationCode.generate(),
        label: command.label,
        invitedBy: command.userId,
        createdAt: now,
        expiresOn,
      });
      try {
        await this.invitations.issue(invitation);
        return invitation;
      } catch (error) {
        if (!(error instanceof InvitationCodeTakenError)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }
}

/** Quién fue invitado, quién aceptó y quién falta. Solo para quien abrió la junta. */
@Injectable()
export class ListCircleInvitationsUseCase {
  constructor(
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(CIRCLE_INVITATIONS) private readonly invitations: CircleInvitationsPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER) private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CIRCLE_INVITATION_SETTINGS_RESOLVER)
    private readonly settings: CircleInvitationSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(query: { circleId: string; userId: string }): Promise<CircleInvitationsView> {
    const [circle, { timeZone }, { linkBaseUrl }] = await Promise.all([
      manageableCircle(this.circles, query.circleId, query.userId),
      this.assignment.current(),
      this.settings.current(),
    ]);
    const today = LocalDate.fromDate(this.clock.now(), timeZone);
    const all = await this.invitations.ofCircle(circle.id);
    return {
      invitations: all.map((invitation) => viewOf(invitation, today, linkBaseUrl)),
      freeTurns: circle.availablePositions().length,
      pending: all.filter((invitation) => invitation.isUsableOn(today)).length,
    };
  }
}

/** Anula una invitación que todavía no se usó: deja de servir. */
@Injectable()
export class RevokeCircleInvitationUseCase {
  constructor(
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(CIRCLE_INVITATIONS) private readonly invitations: CircleInvitationsPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER) private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: {
    circleId: string;
    userId: string;
    invitationId: string;
  }): Promise<void> {
    const [, { timeZone }] = await Promise.all([
      manageableCircle(this.circles, command.circleId, command.userId),
      this.assignment.current(),
    ]);
    const invitation = await this.invitations.byId(command.circleId, command.invitationId);
    if (!invitation) {
      throw new NotFoundError('No se encontró la invitación', 'INVITATION_NOT_FOUND');
    }
    const now = this.clock.now();
    const today = LocalDate.fromDate(now, timeZone);
    /*
     * El agregado decide si se puede, y la escritura condicional decide si se pudo. Las dos hacen
     * falta: la primera da el motivo exacto a quien lo pide, y la segunda cierra la carrera con
     * un invitado que acepta justo entre la lectura y la escritura.
     */
    invitation.revoke(now, today);
    const revoked = await this.invitations.revoke(invitation.id, now);
    if (!revoked) throw new InvitationNotUsableError('already_used');
  }
}
