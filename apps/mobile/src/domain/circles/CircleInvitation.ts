import { DomainError } from '@/domain/shared/errors/DomainError';

import type { SlotsQuote } from './value-objects/Slot';

/**
 * En qué estado está una invitación (COPAYNI-161).
 *
 * `expired` no lo guarda nadie: el backend lo deriva de la fecha en que empieza la junta, porque
 * una invitación deja de servir cuando ya no hay nada a lo que entrar (D17, decisión 6).
 */
export const INVITATION_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'declined',
  'expired',
] as const;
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

/**
 * Lo que la pantalla de quien **recibió** una invitación tiene que dibujar (COPAYNI-162).
 *
 * Un solo valor y no varias banderas: son excluyentes y la pantalla dibuja una cosa, o las
 * condiciones o el motivo por el que no hay nada que decidir. Con banderas independientes
 * existirían combinaciones sin sentido —anulada y llena a la vez— y la app tendría que
 * inventarse una prioridad entre ellas, que es la decisión que no le toca.
 *
 * - `open`: sirve y se puede entrar. El único estado con condiciones (D17, maqueta 4a).
 * - `alreadyMember`: ya está dentro de esa junta. No es un error: se ofrece abrirla.
 * - `alreadyUsed`, `revoked`, `declined`, `expired`: los cuatro motivos de la maqueta 4b.
 * - `alreadyStarted`: la junta arrancó. Solo se ve el día del arranque.
 * - `full`: los turnos se agotaron. Y entonces no se mete a nadie en otra junta.
 */
export const INVITATION_PREVIEW_STATES = [
  'open',
  'alreadyMember',
  'alreadyUsed',
  'revoked',
  'declined',
  'expired',
  'alreadyStarted',
  'full',
] as const;
export type InvitationPreviewState = (typeof INVITATION_PREVIEW_STATES)[number];

/**
 * La invitación que alguien abrió, con las condiciones reales si todavía sirve.
 *
 * `circle` son los **mismos** turnos que cotiza el flujo de unión, con su pozo, su cuota base, su
 * cadencia y, por cada turno, su fecha de cobro y si la regla de confianza lo permite. No es una
 * forma propia a propósito: lo que hay que ver antes de aceptar es lo mismo que antes de unirse.
 */
export interface InvitationPreview {
  code: string;
  state: InvitationPreviewState;
  /** La junta en la que ya está, con `alreadyMember`; `null` en los demás estados. */
  memberOfCircleId: string | null;
  /** Las condiciones, solo con `open`. */
  circle: SlotsQuote | null;
}

/**
 * Los cuatro motivos por los que una invitación ya no sirve, con el nombre del backend.
 *
 * Son un subconjunto de los estados: `full` y `alreadyStarted` no son motivos de la invitación
 * —ella sigue siendo buena, es la junta la que ya no admite a nadie— y por eso no están aquí.
 */
export const INVITATION_BLOCKERS = ['alreadyUsed', 'revoked', 'declined', 'expired'] as const;
export type InvitationBlocker = (typeof INVITATION_BLOCKERS)[number];

/** No existe ninguna invitación con ese código: lo dictaron mal o nunca existió. */
export class InvitationNotFoundError extends DomainError {
  readonly code = 'INVITATION_NOT_FOUND';
}

/**
 * La invitación ya no sirve, al aceptar o al rechazar.
 *
 * Lleva el motivo porque el criterio de la historia es decir **cuál** de las tres cosas pasó, y
 * porque los cuatro llevan a sitios distintos: a quien la perdió en una carrera se le dice que
 * entró otra persona, y a quien la ve anulada, que quien invitó la anuló.
 */
export class InvitationNotUsableError extends DomainError {
  readonly code = 'INVITATION_NOT_USABLE';

  constructor(
    message: string,
    readonly reason: InvitationBlocker,
  ) {
    super(message);
  }
}

/** Lo que cabe en el código: ocho caracteres del alfabeto que se dicta sin confusiones. */
export const INVITATION_CODE_LENGTH = 8;

/** El mismo alfabeto que el backend: sin 0, O, 1, I ni L, que se confunden al dictarlos. */
const INVITATION_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const INVITATION_CODE = new RegExp(`^[${INVITATION_CODE_ALPHABET}]{${INVITATION_CODE_LENGTH}}$`);

export class InvalidInvitationCodeError extends DomainError {
  readonly code = 'INVALID_INVITATION_CODE';
}

/**
 * Normaliza el código igual que el backend: sin espacios y en mayúsculas.
 *
 * Se valida aquí y no solo allá porque el caso que lo justifica es el de la familia que se lo
 * dicta por teléfono: quien lo escribe a mano pone espacios y minúsculas, y eso tiene que
 * funcionar. Lo que no se corrige es una letra que no está en el alfabeto —una O por un cero—:
 * adivinar cuál quiso escribir podría llevarla a la junta de otra persona.
 */
export function parseInvitationCode(raw: string): string {
  const code = raw.trim().replace(/[\s-]/g, '').toUpperCase();
  if (!INVITATION_CODE.test(code)) {
    throw new InvalidInvitationCodeError(`Invalid invitation code: ${raw}`);
  }
  return code;
}

/**
 * El código que lleva un enlace de invitación (`ayni://junta?code=…`), o `null`.
 *
 * Devuelve `null` en lugar de lanzar porque quien llama es la navegación: un enlace con un
 * código roto no debe romper la app, tiene que llevar a la pantalla que pide el código a mano.
 */
export function invitationCodeFromLink(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  try {
    return parseInvitationCode(value);
  } catch {
    return null;
  }
}
