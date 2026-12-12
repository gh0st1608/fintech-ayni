import {
  type CircleInvitation,
  type CircleInvitations,
  INVITATION_BLOCKERS,
  type InvitationBlocker,
  InvitationNotFoundError,
  InvitationNotUsableError,
  type InvitationPreview,
  type IssuedInvitation,
  parseInvitationCode,
  parseInvitationLabel,
} from '@/domain/circles/CircleInvitation';
import type { JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { CircleInvitationsRepositoryPort } from '@/domain/circles/ports/CircleInvitationsRepositoryPort';
import type { PendingInvitationPort } from '@/domain/circles/ports/PendingInvitationPort';
import type { ClipboardPort, SharePort } from '@/domain/referrals/ports/DevicePorts';
import { AppError } from '@/domain/shared/errors/AppError';
import type { IdGeneratorPort } from '@/domain/shared/ports/IdGeneratorPort';

import { joinRejection } from '../joinRejection';

/** El motivo que mandó el backend en `details.reason`, con el nombre del dominio. */
const BLOCKER_BY_REASON: Record<string, InvitationBlocker> = {
  already_used: 'alreadyUsed',
  revoked: 'revoked',
  declined: 'declined',
  expired: 'expired',
};

/**
 * Traduce los rechazos propios de una invitación; los demás pasan tal cual.
 *
 * Un `INVITATION_NOT_USABLE` sin motivo reconocible se queda en `alreadyUsed`, que es el único
 * de los cuatro que no acusa a nadie: decirle «la anuló quien te invitó» a quien en realidad
 * perdió una carrera sería inventarse un reproche entre dos personas de la misma familia.
 */
function invitationRejection(error: unknown): unknown {
  if (!(error instanceof AppError)) return error;
  if (error.code === 'INVITATION_NOT_FOUND') {
    return new InvitationNotFoundError('Invitation not found');
  }
  if (error.code === 'INVITATION_NOT_USABLE') {
    const reason = error.fieldErrors?.reason ?? '';
    return new InvitationNotUsableError(
      `Invitation is no longer usable: ${reason || INVITATION_BLOCKERS[0]}`,
      BLOCKER_BY_REASON[reason] ?? 'alreadyUsed',
    );
  }
  return error;
}

/**
 * Emite una invitación (COPAYNI-161). El nombre se normaliza antes de salir: mandar espacios de
 * sobra haría que el servidor rechazara algo que la persona ve bien escrito.
 */
export class IssueCircleInvitationUseCase {
  constructor(private readonly repository: CircleInvitationsRepositoryPort) {}

  execute(circleId: string, label: string): Promise<IssuedInvitation> {
    return this.repository.issue(circleId, parseInvitationLabel(label));
  }
}

export class ListCircleInvitationsUseCase {
  constructor(private readonly repository: CircleInvitationsRepositoryPort) {}

  execute(circleId: string, signal?: AbortSignal): Promise<CircleInvitations> {
    return this.repository.listOf(circleId, signal);
  }
}

export class RevokeCircleInvitationUseCase {
  constructor(private readonly repository: CircleInvitationsRepositoryPort) {}

  execute(circleId: string, invitationId: string): Promise<void> {
    return this.repository.revoke(circleId, invitationId);
  }
}

/**
 * Guarda el código de un enlace de invitación (`ayni://junta?code=…`) hasta que haya sesión.
 *
 * Un código mal formado se ignora y nunca rompe la navegación: un enlace roto tiene que llevar a
 * la pantalla que lo pide a mano, no a una pantalla en blanco.
 */
export class CapturePendingInvitationUseCase {
  constructor(private readonly pending: PendingInvitationPort) {}

  async execute(raw: unknown): Promise<boolean> {
    if (typeof raw !== 'string') return false;
    try {
      await this.pending.save(parseInvitationCode(raw));
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Recoge el código guardado, **una sola vez**: lo devuelve y lo borra.
 *
 * Lo borra antes de que la pantalla llegue a abrirse a propósito. Si se guardara hasta después de
 * decidir, cada arranque de la zona privada volvería a llevar a la invitación a quien ya la
 * rechazó. Aquí no se acepta nada: esto solo lleva a la persona a verla.
 */
export class TakePendingInvitationUseCase {
  constructor(private readonly pending: PendingInvitationPort) {}

  /** Nunca lanza: un almacenamiento que falla no debe impedir entrar a la app. */
  async execute(): Promise<string | null> {
    try {
      const code = await this.pending.get();
      if (code) await this.pending.clear();
      return code;
    } catch {
      return null;
    }
  }
}

/**
 * Las condiciones de una invitación antes de decidir (COPAYNI-162).
 *
 * El código se normaliza aquí: la pantalla lo recibe tecleado por alguien a quien se lo dictaron
 * por teléfono, con espacios y en minúsculas. Mirar la invitación **no la consume**, así que esta
 * llamada se puede repetir —al reintentar, al volver de verificar la identidad— sin gastarla.
 */
export class PreviewCircleInvitationUseCase {
  constructor(private readonly repository: CircleInvitationsRepositoryPort) {}

  async execute(rawCode: string, signal?: AbortSignal): Promise<InvitationPreview> {
    const code = parseInvitationCode(rawCode);
    try {
      return await this.repository.preview(code, signal);
    } catch (error) {
      throw invitationRejection(error);
    }
  }
}

/**
 * Entra a la junta con la invitación: la misma unión, con su precio congelado y su pagaré.
 *
 * La Idempotency-Key se genera una vez por código y turno y se repite en los reintentos, igual
 * que al unirse: si una respuesta se perdió, el backend devuelve la misma unión en vez de crear
 * otra. Cambiar de turno genera una clave nueva, porque es otro pedido.
 *
 * Los rechazos salen traducidos por los dos lados: los de la invitación —ya usada, anulada,
 * rechazada, vencida— y los de la unión, que la invitación **no exime**. Quien entra por aquí
 * sigue pasando la verificación de identidad, la regla de su tipo de turno y su límite mensual.
 */
export class AcceptCircleInvitationUseCase {
  private current: { request: string; key: string } | null = null;

  constructor(
    private readonly repository: CircleInvitationsRepositoryPort,
    private readonly ids: IdGeneratorPort,
  ) {}

  async execute(rawCode: string, position: number, termsVersion: string): Promise<JoinedCircle> {
    const code = parseInvitationCode(rawCode);
    try {
      return await this.repository.accept(
        code,
        { position, termsVersion },
        this.keyFor(`${code}:${position}`),
      );
    } catch (error) {
      throw invitationRejection(joinRejection(error));
    }
  }

  private keyFor(request: string): string {
    if (this.current?.request !== request) {
      this.current = { request, key: this.ids.next() };
    }
    return this.current.key;
  }
}

/**
 * Rechaza la invitación. No queda nada registrado contra quien rechaza: el servidor guarda la
 * fecha, no la persona, y quien invitó lo ve con el nombre que él mismo escribió.
 */
export class DeclineCircleInvitationUseCase {
  constructor(private readonly repository: CircleInvitationsRepositoryPort) {}

  async execute(rawCode: string): Promise<void> {
    const code = parseInvitationCode(rawCode);
    try {
      await this.repository.decline(code);
    } catch (error) {
      throw invitationRejection(error);
    }
  }
}

/**
 * Comparte la invitación por la hoja nativa, con el enlace al final para que las apps lo detecten.
 *
 * El mensaje lo arma la pantalla, que es la que sabe el idioma y puede formatear el pozo y la
 * cuota: los textos de i18n no llevan monedas, se formatean en runtime.
 */
export class ShareCircleInvitationUseCase {
  constructor(private readonly sharer: SharePort) {}

  execute(invitation: CircleInvitation, message: string): Promise<boolean> {
    return this.sharer.share(`${message}\n${invitation.link}`);
  }
}

/** La salida cuando la hoja nativa no ofrece el canal que la persona usa (D17, maqueta 3c). */
export class CopyCircleInvitationLinkUseCase {
  constructor(private readonly clipboard: ClipboardPort) {}

  execute(invitation: CircleInvitation): Promise<void> {
    return this.clipboard.copy(invitation.link);
  }
}
