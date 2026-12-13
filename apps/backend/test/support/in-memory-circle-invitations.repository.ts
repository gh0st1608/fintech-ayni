import {
  type CircleInvitationsPort,
  InvitationCodeTakenError,
} from '@src/modules/circles/application/ports/circle-invitations.port';
import { CircleInvitation } from '@src/modules/circles/domain/entities/circle-invitation';

/**
 * Doble de prueba con la semántica que exige el puerto: el código es único en toda la tabla y los
 * tres desenlaces son condicionales, como el `UPDATE … WHERE revoked_at IS NULL AND accepted_at
 * IS NULL AND declined_at IS NULL` del adaptador real. Un doble que escribiera siempre dejaría
 * verde la carrera que ese `WHERE` existe para cerrar: dos personas con el mismo enlace
 * reenviado entrando las dos.
 */
export class InMemoryCircleInvitations implements CircleInvitationsPort {
  private readonly rows = new Map<string, CircleInvitation>();

  /** Para preparar un escenario sin pasar por el caso de uso. */
  add(invitation: CircleInvitation): void {
    this.rows.set(invitation.id, invitation);
  }

  get all(): CircleInvitation[] {
    return [...this.rows.values()];
  }

  issue(invitation: CircleInvitation): Promise<void> {
    if (this.all.some((one) => one.code === invitation.code)) {
      return Promise.reject(new InvitationCodeTakenError());
    }
    this.rows.set(invitation.id, invitation);
    return Promise.resolve();
  }

  ofCircle(circleId: string): Promise<CircleInvitation[]> {
    const mine = this.all
      .filter((one) => one.circleId === circleId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return Promise.resolve(mine);
  }

  byId(circleId: string, invitationId: string): Promise<CircleInvitation | null> {
    const found = this.rows.get(invitationId);
    return Promise.resolve(found && found.circleId === circleId ? found : null);
  }

  byCode(code: string): Promise<CircleInvitation | null> {
    return Promise.resolve(this.all.find((one) => one.code === code) ?? null);
  }

  revoke(invitationId: string, at: Date): Promise<boolean> {
    return this.ifPending(invitationId, (one) => one.revoke(at, one.expiresOn));
  }

  accept(invitationId: string, userId: string, at: Date): Promise<boolean> {
    return this.ifPending(invitationId, (one) => one.accept(userId, at, one.expiresOn));
  }

  releaseAcceptance(invitationId: string, userId: string): Promise<void> {
    const found = this.rows.get(invitationId);
    // Solo la que consumió esa persona, como el `WHERE accepted_by = $2` del adaptador real.
    if (found?.acceptedBy === userId) {
      this.rows.set(
        invitationId,
        CircleInvitation.restore({ ...found, acceptedBy: null, acceptedAt: null }),
      );
    }
    return Promise.resolve();
  }

  decline(invitationId: string, at: Date): Promise<boolean> {
    return this.ifPending(invitationId, (one) => one.decline(at, one.expiresOn));
  }

  /**
   * Escribe el desenlace solo si los tres siguen vacíos, como el adaptador real.
   *
   * La fecha de hoy que se le pasa al agregado es la de caducidad de la invitación, así que el
   * vencimiento no entra: lo decide el caso de uso, y este doble solo imita lo que la base de
   * datos puede comprobar en un `UPDATE`.
   */
  private ifPending(
    invitationId: string,
    outcome: (invitation: CircleInvitation) => CircleInvitation,
  ): Promise<boolean> {
    const found = this.rows.get(invitationId);
    if (!found || found.acceptedAt || found.revokedAt || found.declinedAt) {
      return Promise.resolve(false);
    }
    this.rows.set(invitationId, outcome(found));
    return Promise.resolve(true);
  }
}
