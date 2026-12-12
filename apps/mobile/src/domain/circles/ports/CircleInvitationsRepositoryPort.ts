import type { CircleInvitations, IssuedInvitation } from '../CircleInvitation';

/**
 * Invitaciones de una junta privada (COPAYNI-161): los tres endpoints de
 * `/v1/circles/:circleId/invitations`, que son solo de quien la abrió.
 *
 * Un rechazo llega como `AppError` con el código del backend: `CIRCLE_NOT_FOUND` a quien no es
 * miembro —el mismo que si la junta no existiera—, `NOT_CIRCLE_ORIGINATOR` al miembro que no la
 * abrió y `CIRCLE_NOT_PRIVATE` en una junta pública.
 */
export interface CircleInvitationsRepositoryPort {
  /** Emite una invitación nueva y devuelve el estado de la junta tras emitirla. */
  issue(circleId: string, label: string): Promise<IssuedInvitation>;
  listOf(circleId: string, signal?: AbortSignal): Promise<CircleInvitations>;
  /** Anula una que todavía no se usó; `INVITATION_NOT_USABLE` si llegó tarde. */
  revoke(circleId: string, invitationId: string): Promise<void>;
}
