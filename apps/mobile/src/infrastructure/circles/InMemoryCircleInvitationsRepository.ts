import type {
  CircleInvitation,
  CircleInvitations,
  IssuedInvitation,
} from '@/domain/circles/CircleInvitation';
import type { CircleInvitationsRepositoryPort } from '@/domain/circles/ports/CircleInvitationsRepositoryPort';
import { AppError } from '@/domain/shared/errors/AppError';
import { simulateLatency } from '@/infrastructure/fake/simulateLatency';

/** El mismo alfabeto que el backend: se puede dictar por teléfono. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
/** La base del enlace que en el backend es un parámetro de negocio. */
const LINK_BASE = 'ayni://junta';

/**
 * Invitaciones falsas (solo dev y pruebas), con las reglas de COPAYNI-161.
 *
 * Reproduce las dos que cambian la pantalla: se pueden emitir **más invitaciones que turnos
 * libres** —la advertencia del originador se puede ver en dev sin backend— y anular una ya
 * anulada falla con `INVITATION_NOT_USABLE`, que es lo que la pantalla tiene que distinguir de
 * un fallo de red.
 */
export class InMemoryCircleInvitationsRepository implements CircleInvitationsRepositoryPort {
  private readonly byCircle = new Map<string, CircleInvitation[]>();
  private readonly latencyMs: number;
  /** Turnos de la junta, para calcular los libres igual que el servidor. */
  private readonly turns: number;
  /** Turnos que ya tiene alguien, quien la abrió incluido. */
  private readonly taken: number;

  constructor(options: { latencyMs?: number; turns?: number; taken?: number } = {}) {
    this.latencyMs = options.latencyMs ?? 300;
    this.turns = options.turns ?? 6;
    this.taken = options.taken ?? 1;
  }

  async issue(circleId: string, label: string): Promise<IssuedInvitation> {
    await simulateLatency(this.latencyMs);
    const code = Array.from(
      { length: CODE_LENGTH },
      () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
    ).join('');
    const invitation: CircleInvitation = {
      id: `inv-${code}`,
      code,
      label,
      status: 'pending',
      createdAt: new Date(),
      expiresOn: '2027-06-01',
      link: `${LINK_BASE}?code=${code}`,
    };
    // La más reciente primero, como la lista del servidor.
    this.byCircle.set(circleId, [invitation, ...(this.byCircle.get(circleId) ?? [])]);
    const { freeTurns, pending } = this.countsOf(circleId);
    return { invitation, freeTurns, pending };
  }

  async listOf(circleId: string, signal?: AbortSignal): Promise<CircleInvitations> {
    await simulateLatency(this.latencyMs, signal);
    return { invitations: [...(this.byCircle.get(circleId) ?? [])], ...this.countsOf(circleId) };
  }

  async revoke(circleId: string, invitationId: string): Promise<void> {
    await simulateLatency(this.latencyMs);
    const invitations = this.byCircle.get(circleId) ?? [];
    const invitation = invitations.find((one) => one.id === invitationId);
    if (!invitation) {
      throw new AppError('not_found', 'Invitation not found', { code: 'INVITATION_NOT_FOUND' });
    }
    if (invitation.status !== 'pending') {
      throw new AppError('conflict', 'Invitation is no longer usable', {
        code: 'INVITATION_NOT_USABLE',
        fieldErrors: { reason: invitation.status === 'accepted' ? 'already_used' : 'revoked' },
      });
    }
    this.byCircle.set(
      circleId,
      invitations.map((one) => (one.id === invitationId ? { ...one, status: 'revoked' } : one)),
    );
  }

  private countsOf(circleId: string): { freeTurns: number; pending: number } {
    const invitations = this.byCircle.get(circleId) ?? [];
    const accepted = invitations.filter((one) => one.status === 'accepted').length;
    return {
      freeTurns: Math.max(0, this.turns - this.taken - accepted),
      pending: invitations.filter((one) => one.status === 'pending').length,
    };
  }
}
