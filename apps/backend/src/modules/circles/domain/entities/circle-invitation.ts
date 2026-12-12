import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { ConflictError, DomainError } from '../../../../shared/errors/app-error';

/**
 * Por qué una invitación no se puede usar (COPAYNI-161, COPAYNI-162).
 *
 * Son los cuatro motivos que dependen de la invitación. El estado de la maqueta 4b de D17 que no
 * está aquí —«la junta ya no tiene turnos libres»— falta a propósito: no es una propiedad de la
 * invitación sino de la junta, y puede cambiar entre que se mira y se acepta. Lo decide quien
 * tiene la junta delante, no este agregado.
 */
export const INVITATION_BLOCKERS = ['already_used', 'revoked', 'declined', 'expired'] as const;
export type InvitationBlocker = (typeof INVITATION_BLOCKERS)[number];

/**
 * En qué estado está una invitación.
 *
 * `expired` no se guarda: se deriva de la fecha de arranque de la junta cada vez que se pregunta.
 * Guardarlo obligaría a un proceso que recorriera la tabla para caducarlas, y entre una pasada y
 * la siguiente habría invitaciones vencidas que la fila diría que siguen vivas.
 */
export const INVITATION_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'declined',
  'expired',
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export class InvitationNotUsableError extends ConflictError {
  constructor(readonly blocker: InvitationBlocker) {
    super('INVITATION_NOT_USABLE', 'Esta invitación ya no se puede usar', { reason: blocker });
  }
}

export class InvitationLabelRequiredError extends DomainError {
  constructor() {
    super('INVITATION_LABEL_REQUIRED', 'La invitación necesita un nombre', { label: 'required' });
  }
}

/** Lo que cabe en el nombre que pone quien invita: un nombre de pila o un apodo, no un texto. */
export const INVITATION_LABEL_MAX_LENGTH = 60;

export interface CircleInvitationProps {
  id: string;
  circleId: string;
  code: string;
  /**
   * El nombre que escribió quien invita, para reconocer a quién le mandó cada enlace.
   *
   * No sale de ningún dato del invitado —todavía no hay invitado— y **solo lo ve quien invitó**.
   * Es lo que permite que la pantalla diga «Mamá aceptó, el hermano todavía no» sin pedirle a
   * nadie un teléfono ni un correo antes de tiempo.
   */
  label: string;
  invitedBy: string;
  createdAt: Date;
  /** Cuando empieza la junta: pasada esa fecha, entrar ya no tendría sentido (D17, decisión 6). */
  expiresOn: LocalDate;
  revokedAt?: Date | null;
  acceptedBy?: string | null;
  acceptedAt?: Date | null;
  /**
   * Cuándo la rechazó quien la recibió (COPAYNI-162).
   *
   * **La fecha sola, sin quién.** Un criterio de la historia es que rechazar no deje nada
   * registrado contra quien rechaza, y guardar su identificador sería justo eso: una fila que
   * dice «esta persona dijo no», consultable para siempre. Quien invitó no la necesita —ya sabe a
   * quién le mandó cada enlace, por el nombre que él mismo escribió— y con la fecha su pantalla
   * ya puede decir «el hermano lo rechazó el martes».
   */
  declinedAt?: Date | null;
}

/**
 * Una invitación a una junta privada: **una por persona y de un solo uso** (COPAYNI-161).
 *
 * Esa forma no es un detalle de implementación, la exige la historia. Con un enlace único para
 * toda la junta no se podría anular el de una sola persona ni decir quién aceptó y quién falta,
 * que son dos de sus criterios; y un enlace reenviado daría entrada a un desconocido a la junta
 * entera, que es justo la fuga que COPAYNI-164 cerró. Con una por persona, lo peor que hace un
 * reenvío es gastar **un** turno, y quien invitó lo ve y puede anular los demás.
 *
 * La invitación **no reserva** el turno. Se elige al aceptar, por dos razones: reservar dejaría
 * que un invitado que no contesta bloqueara la junta sin que nadie pudiera distinguirlo de uno
 * que va a entrar mañana, y el turno que alguien puede tomar depende de su perfil, que puede
 * cambiar entre que se le invita y que acepta.
 */
export class CircleInvitation {
  private constructor(
    readonly id: string,
    readonly circleId: string,
    readonly code: string,
    readonly label: string,
    readonly invitedBy: string,
    readonly createdAt: Date,
    readonly expiresOn: LocalDate,
    readonly revokedAt: Date | null,
    readonly acceptedBy: string | null,
    readonly acceptedAt: Date | null,
    readonly declinedAt: Date | null,
  ) {}

  /** Emite una invitación nueva. El código ya viene generado: su unicidad la decide quien guarda. */
  static issue(props: {
    id: string;
    circleId: string;
    code: string;
    label: string;
    invitedBy: string;
    createdAt: Date;
    expiresOn: LocalDate;
  }): CircleInvitation {
    return CircleInvitation.restore(props);
  }

  static restore(props: CircleInvitationProps): CircleInvitation {
    const label = props.label.trim().replace(/\s+/g, ' ');
    if (!label || label.length > INVITATION_LABEL_MAX_LENGTH) {
      throw new InvitationLabelRequiredError();
    }
    return new CircleInvitation(
      props.id,
      props.circleId,
      props.code,
      label,
      props.invitedBy,
      props.createdAt,
      props.expiresOn,
      props.revokedAt ?? null,
      props.acceptedBy ?? null,
      props.acceptedAt ?? null,
      props.declinedAt ?? null,
    );
  }

  /**
   * Por qué no se puede usar hoy, o `null` si se puede.
   *
   * El orden importa y es el de los hechos consumados: una invitación que ya se usó lo dice
   * aunque además esté vencida, porque «alguien entró con ella» describe lo que pasó y «venció»
   * no. Quien la recibe ve el motivo verdadero y sabe qué pedir.
   */
  blockerOn(today: LocalDate): InvitationBlocker | null {
    if (this.acceptedAt) return 'already_used';
    if (this.revokedAt) return 'revoked';
    if (this.declinedAt) return 'declined';
    if (today.isAfter(this.expiresOn)) return 'expired';
    return null;
  }

  isUsableOn(today: LocalDate): boolean {
    return this.blockerOn(today) === null;
  }

  statusOn(today: LocalDate): InvitationStatus {
    const blocker = this.blockerOn(today);
    if (blocker === 'already_used') return 'accepted';
    if (blocker === 'revoked') return 'revoked';
    if (blocker === 'declined') return 'declined';
    if (blocker === 'expired') return 'expired';
    return 'pending';
  }

  /** Si la aceptó esta persona: su reintento no es el reenvío de otro (COPAYNI-162). */
  wasAcceptedBy(userId: string): boolean {
    return this.acceptedBy === userId;
  }

  /**
   * Anula una invitación que todavía no se usó.
   *
   * Anular una ya aceptada no es anular: la persona está dentro de la junta, y sacarla es otra
   * operación con otras consecuencias —el pagaré, su turno, lo que haya aportado—. Anular una ya
   * anulada no hace nada malo, pero devolver la misma fecha escondería que la segunda llamada
   * llegó tarde; es más honesto que el caso de uso decida.
   */
  revoke(at: Date, today: LocalDate): CircleInvitation {
    const blocker = this.blockerOn(today);
    if (blocker === 'already_used' || blocker === 'revoked' || blocker === 'declined') {
      throw new InvitationNotUsableError(blocker);
    }
    return this.outcome({ revokedAt: at });
  }

  /** La consume quien entra con ella (COPAYNI-162). Quien guarda hace que sea una sola vez. */
  accept(userId: string, at: Date, today: LocalDate): CircleInvitation {
    const blocker = this.blockerOn(today);
    if (blocker) throw new InvitationNotUsableError(blocker);
    return this.outcome({ acceptedBy: userId, acceptedAt: at });
  }

  /**
   * La rechaza quien la recibió (COPAYNI-162): deja de servir y quien invitó lo ve.
   *
   * Rechazar una vencida se admite, igual que anularla, y su motivo pasa a ser el rechazo: la
   * persona contestó, y «dijo que no» describe mejor lo que pasó que «se le pasó el plazo». Lo
   * que no se admite es rechazar lo que ya terminó de otra forma, porque eso no es contestar.
   *
   * No recibe al que rechaza, y no es un olvido: lo que se guarda es la fecha. Ver `declinedAt`.
   */
  decline(at: Date, today: LocalDate): CircleInvitation {
    const blocker = this.blockerOn(today);
    if (blocker === 'already_used' || blocker === 'revoked' || blocker === 'declined') {
      throw new InvitationNotUsableError(blocker);
    }
    return this.outcome({ declinedAt: at });
  }

  /**
   * La misma invitación con un desenlace, que es excluyente: anulada, aceptada o rechazada.
   *
   * Excluyente de verdad, y por eso cada desenlace parte de los tres en blanco en lugar de
   * conservar lo que hubiera: la tabla lo exige con una restricción, y dejar que uno arrastrara
   * otro daría una fila que la base no acepta y un agregado que dice dos cosas a la vez.
   */
  private outcome(
    outcome: Partial<
      Pick<CircleInvitationProps, 'revokedAt' | 'acceptedBy' | 'acceptedAt' | 'declinedAt'>
    >,
  ): CircleInvitation {
    return new CircleInvitation(
      this.id,
      this.circleId,
      this.code,
      this.label,
      this.invitedBy,
      this.createdAt,
      this.expiresOn,
      outcome.revokedAt ?? null,
      outcome.acceptedBy ?? null,
      outcome.acceptedAt ?? null,
      outcome.declinedAt ?? null,
    );
  }
}
