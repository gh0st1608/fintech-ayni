import {
  type CircleInvitation,
  type CircleInvitations,
  type IssuedInvitation,
  parseInvitationLabel,
} from '@/domain/circles/CircleInvitation';
import type { CircleInvitationsRepositoryPort } from '@/domain/circles/ports/CircleInvitationsRepositoryPort';
import type { ClipboardPort, SharePort } from '@/domain/referrals/ports/DevicePorts';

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
