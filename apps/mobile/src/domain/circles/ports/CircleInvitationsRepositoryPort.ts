import type { CircleInvitations, InvitationPreview, IssuedInvitation } from '../CircleInvitation';
import type { JoinedCircle } from '../JoinedCircle';

/**
 * Las invitaciones a una junta privada, por los dos lados.
 *
 * **El de quien invitó** (COPAYNI-161): los tres endpoints de
 * `/v1/circles/:circleId/invitations`, que son solo de quien abrió la junta. Un rechazo llega
 * como `AppError` con el código del backend: `CIRCLE_NOT_FOUND` a quien no es miembro —el mismo
 * que si la junta no existiera—, `NOT_CIRCLE_ORIGINATOR` al miembro que no la abrió y
 * `CIRCLE_NOT_PRIVATE` en una junta pública.
 *
 * **El de quien la recibió** (COPAYNI-162): los tres de `/v1/invitations/:code`, donde el código
 * es la única llave. Quien abre una invitación no conoce el identificador de la junta, y tampoco
 * debe conocerlo antes de que la invitación se compruebe.
 *
 * Los dos lados en un puerto y no en dos porque son la misma colección vista desde dos sitios: un
 * doble de prueba tiene que poder emitir una invitación y abrirla, que es el camino que la épica
 * entera describe.
 */
export interface CircleInvitationsRepositoryPort {
  /** Emite una invitación nueva y devuelve el estado de la junta tras emitirla. */
  issue(circleId: string, label: string): Promise<IssuedInvitation>;
  listOf(circleId: string, signal?: AbortSignal): Promise<CircleInvitations>;
  /** Anula una que todavía no se usó; `INVITATION_NOT_USABLE` si llegó tarde. */
  revoke(circleId: string, invitationId: string): Promise<void>;
  /**
   * Las condiciones de la invitación antes de decidir, o el motivo por el que no hay nada que
   * decidir. **No la consume**: se puede mirar dos veces.
   *
   * `INVITATION_NOT_FOUND` si no existe ninguna con ese código.
   */
  preview(code: string, signal?: AbortSignal): Promise<InvitationPreview>;
  /**
   * Entra a la junta con la invitación: la unión de siempre, con su precio congelado y su pagaré.
   *
   * Los rechazos son los de unirse —`NATIONAL_ID_REQUIRED`, `MONTHLY_LIMIT_EXCEEDED`,
   * `SLOT_TAKEN`…— más `INVITATION_NOT_USABLE` con el motivo. Cuando falla la unión, el servidor
   * suelta la invitación y vuelve a servir.
   */
  accept(
    code: string,
    request: { position: number; termsVersion: string },
    idempotencyKey: string,
  ): Promise<JoinedCircle>;
  /** La rechaza. Deja de servir y quien invitó lo ve; no se guarda quién rechazó. */
  decline(code: string): Promise<void>;
}
