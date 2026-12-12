import { DomainError } from '@/domain/shared/errors/DomainError';

/**
 * En qué estado está una invitación (COPAYNI-161).
 *
 * `expired` no lo guarda nadie: el backend lo deriva de la fecha en que empieza la junta, porque
 * una invitación deja de servir cuando ya no hay nada a lo que entrar (D17, decisión 6).
 */
export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/**
 * Una invitación a una junta privada: **una por persona y de un solo uso**.
 *
 * `label` es el nombre que escribió quien invita y **solo él lo ve**. No sale de ningún dato del
 * invitado, porque todavía no hay invitado: es lo que permite decir «Mamá aceptó, el hermano
 * todavía no» sin pedirle a nadie un teléfono ni un correo antes de tiempo.
 */
export interface CircleInvitation {
  id: string;
  /** Ocho caracteres sin 0, O, 1, I ni L: en una familia se dicta por teléfono. */
  code: string;
  label: string;
  status: InvitationStatus;
  createdAt: Date;
  /** El día que empieza la junta (YYYY-MM-DD): pasado, la invitación ya no sirve. */
  expiresOn: string;
  /** Enlace que se comparte; lleva el código. */
  link: string;
}

/** Las invitaciones de una junta con lo que hace falta para avisar al originador. */
export interface CircleInvitations {
  /** De la más reciente a la más antigua. */
  invitations: CircleInvitation[];
  /** Turnos que todavía no tiene nadie. */
  freeTurns: number;
  /** Invitaciones vivas: ni usadas, ni anuladas, ni vencidas. */
  pending: number;
}

/**
 * Lo que responde emitir una invitación: la nueva y el recuento ya actualizado.
 *
 * El recuento viaja con ella y no se recalcula en la app porque es lo que decide si la pantalla
 * advierte: `pending` lo cuenta el servidor, que es el único que sabe si alguien aceptó mientras
 * se escribía el nombre.
 */
export interface IssuedInvitation {
  invitation: CircleInvitation;
  freeTurns: number;
  pending: number;
}

/** Lo que cabe en el nombre: un nombre de pila o un apodo, no un texto. */
export const INVITATION_LABEL_MAX_LENGTH = 60;

export class InvitationLabelRequiredError extends DomainError {
  readonly code = 'INVITATION_LABEL_REQUIRED';
}

/** Normaliza el nombre igual que el backend, para no mandar lo que allí se rechazaría. */
export function parseInvitationLabel(raw: string): string {
  const label = raw.trim().replace(/\s+/g, ' ');
  if (!label || label.length > INVITATION_LABEL_MAX_LENGTH) {
    throw new InvitationLabelRequiredError('Invitation label must be 1 to 60 characters');
  }
  return label;
}

/**
 * Hay más invitaciones vivas que turnos libres.
 *
 * No bloquea: se emiten tantas como se quiera (D17, decisión 5), porque una invitación no reserva
 * el turno —el turno se elige al aceptar— y reservarlo dejaría que un invitado que no contesta
 * bloqueara la junta. Lo que la pantalla hace con esto es **advertir** que entran los primeros
 * que acepten, que es la verdad, en lugar de impedir una invitación legítima.
 */
export function moreInvitationsThanTurns({ freeTurns, pending }: CircleInvitations): boolean {
  return pending > freeTurns;
}
