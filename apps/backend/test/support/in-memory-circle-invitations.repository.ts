import {
  type CircleInvitationsPort,
  InvitationCodeTakenError,
} from '@src/modules/circles/application/ports/circle-invitations.port';
import { type CircleInvitation } from '@src/modules/circles/domain/entities/circle-invitation';

/**
 * Doble de prueba con la semántica que exige el puerto: el código es único en toda la tabla y la
 * anulación es condicional, como el `UPDATE … WHERE revoked_at IS NULL AND accepted_at IS NULL`
 * del adaptador real. Un doble que anulara siempre dejaría verde la carrera que ese `WHERE`
 * existe para cerrar.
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
    const found = this.rows.get(invitationId);
    if (!found || found.acceptedAt || found.revokedAt) return Promise.resolve(false);
    this.rows.set(invitationId, found.revoke(at, found.expiresOn));
    return Promise.resolve(true);
  }
}
