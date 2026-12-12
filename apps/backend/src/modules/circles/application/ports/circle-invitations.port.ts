import { ConflictError } from '../../../../shared/errors/app-error';
import { type CircleInvitation } from '../../domain/entities/circle-invitation';

export const CIRCLE_INVITATIONS = Symbol('CIRCLE_INVITATIONS');

/**
 * Dos personas distintas sacaron el mismo código a la vez, o el generador repitió uno.
 *
 * Con 8 caracteres de 31 hay 8,5 × 10¹¹ combinaciones, así que es rarísimo; pero «rarísimo» no
 * es «imposible», y un código repetido mandaría a alguien a la junta equivocada. Lo detecta el
 * índice único de la tabla, que es el único sitio donde se puede detectar de verdad.
 */
export class InvitationCodeTakenError extends ConflictError {
  constructor() {
    super('INVITATION_CODE_TAKEN', 'Ese código de invitación ya existe');
  }
}

export interface CircleInvitationsPort {
  /** Guarda una invitación nueva. Lanza `InvitationCodeTakenError` si el código ya existe. */
  issue(invitation: CircleInvitation): Promise<void>;
  /** Las de una junta, de la más reciente a la más antigua. */
  ofCircle(circleId: string): Promise<CircleInvitation[]>;
  /** Una invitación de esa junta, o `null`. Pide las dos para que un id ajeno no cuele. */
  byId(circleId: string, invitationId: string): Promise<CircleInvitation | null>;
  /** Por su código, para quien la recibió (COPAYNI-162). */
  byCode(code: string): Promise<CircleInvitation | null>;
  /**
   * Anula la invitación **solo si sigue pendiente**, y dice si lo consiguió.
   *
   * Es condicional en la propia escritura y no un `save` del agregado leído antes: entre leer y
   * guardar, el invitado puede haber aceptado. Con un `save` ciego, anular pisaría una aceptación
   * ya ocurrida y dejaría a alguien dentro de la junta con su invitación marcada como anulada.
   */
  revoke(invitationId: string, at: Date): Promise<boolean>;
}
