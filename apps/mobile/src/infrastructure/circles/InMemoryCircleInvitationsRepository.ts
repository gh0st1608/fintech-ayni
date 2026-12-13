import type {
  CircleInvitation,
  CircleInvitations,
  InvitationPreview,
  InvitationPreviewState,
  IssuedInvitation,
} from '@/domain/circles/CircleInvitation';
import type { JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { CircleInvitationsRepositoryPort } from '@/domain/circles/ports/CircleInvitationsRepositoryPort';
import type { CircleMembershipRepositoryPort } from '@/domain/circles/ports/CircleMembershipRepositoryPort';
import type { CircleQuoteRepositoryPort } from '@/domain/circles/ports/CircleQuoteRepositoryPort';
import type { SlotsQuote } from '@/domain/circles/value-objects/Slot';
import { AppError } from '@/domain/shared/errors/AppError';
import { Money } from '@/domain/shared/value-objects/Money';
import { simulateLatency } from '@/infrastructure/fake/simulateLatency';

import { InMemoryCircleMembershipRepository } from './InMemoryCircleMembershipRepository';
import { InMemoryCircleQuoteRepository } from './InMemoryCircleQuoteRepository';

/** El mismo alfabeto que el backend: se puede dictar por teléfono. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
/** La base del enlace que en el backend es un parámetro de negocio. */
const LINK_BASE = 'ayni://junta';

/** La junta de las invitaciones sembradas: la que se ve al abrir un código de dev. */
const INVITED_CIRCLE_ID = 'fake-private-circle';
/** Pozo y turnos de esa junta, en unidades mayores: 3.000 en 6 turnos, cuota de 500. */
const INVITED_PAYOUT = 3_000;
const INVITED_TURNS = 6;

/**
 * Códigos sembrados, uno por estado (COPAYNI-162).
 *
 * Los ocho estados de la maqueta 4b no se pueden provocar desde la app —hacen falta la junta
 * llena, el arranque de ayer, el enlace que usó otro—, así que en dev cada uno tiene su código.
 * Todos siguen el alfabeto del backend: se pueden teclear en la pantalla del código.
 */
const SEEDED: Record<string, InvitationPreviewState> = {
  AYNA2345: 'open',
  AYNA2346: 'revoked',
  AYNA2347: 'expired',
  AYNA2348: 'declined',
  AYNA2349: 'alreadyUsed',
  AYNA2352: 'full',
  AYNA2353: 'alreadyStarted',
  AYNA2354: 'alreadyMember',
};

/** Los cuatro motivos de invitación, con el nombre que les da el backend en `details.reason`. */
const REASON_BY_STATE: Partial<Record<InvitationPreviewState, string>> = {
  alreadyUsed: 'already_used',
  revoked: 'revoked',
  declined: 'declined',
  expired: 'expired',
};

/**
 * Invitaciones falsas (solo dev y pruebas), con las reglas de COPAYNI-161.
 *
 * Reproduce las dos que cambian la pantalla: se pueden emitir **más invitaciones que turnos
 * libres** —la advertencia del originador se puede ver en dev sin backend— y anular una ya
 * anulada falla con `INVITATION_NOT_USABLE`, que es lo que la pantalla tiene que distinguir de
 * un fallo de red.
 */
export interface InMemoryCircleInvitationsOptions {
  latencyMs?: number;
  /** Turnos de la junta, para calcular los libres igual que el servidor. */
  turns?: number;
  /** Turnos que ya tiene alguien, quien la abrió incluido. */
  taken?: number;
  /**
   * Moneda del pozo de las invitaciones sembradas.
   *
   * Obligatoria, y no con un valor por omisión, porque la moneda por defecto se decide en un solo
   * sitio: la configuración (COPAYNI-17). Un falso que invente un pozo tiene que preguntarla.
   */
  currency: string;
  /**
   * A dónde entra quien acepta.
   *
   * Es el mismo falso de membresías que el contenedor da a las demás pantallas, para que la junta
   * a la que se entra por invitación aparezca después en mis juntas: entrar por invitación es la
   * misma membresía con otra puerta, y en dev tiene que verse igual.
   */
  membership?: CircleMembershipRepositoryPort;
  /** De dónde salen las condiciones que se ven antes de aceptar. */
  quote?: CircleQuoteRepositoryPort;
}

export class InMemoryCircleInvitationsRepository implements CircleInvitationsRepositoryPort {
  private readonly byCircle = new Map<string, CircleInvitation[]>();
  private readonly latencyMs: number;
  private readonly turns: number;
  private readonly taken: number;
  private readonly payout: Money;
  private readonly membership: CircleMembershipRepositoryPort;
  private readonly quote: CircleQuoteRepositoryPort;
  /** Lo que ya le pasó a cada código sembrado; lo emitido vive en `byCircle`. */
  private readonly outcomes = new Map<string, InvitationPreviewState>();

  constructor(options: InMemoryCircleInvitationsOptions) {
    this.latencyMs = options.latencyMs ?? 300;
    this.turns = options.turns ?? 6;
    this.taken = options.taken ?? 1;
    this.payout = Money.fromMajor(INVITED_PAYOUT, options.currency);
    this.membership = options.membership ?? new InMemoryCircleMembershipRepository();
    this.quote =
      options.quote ?? new InMemoryCircleQuoteRepository({ circleId: INVITED_CIRCLE_ID });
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

  async preview(code: string, signal?: AbortSignal): Promise<InvitationPreview> {
    await simulateLatency(this.latencyMs, signal);
    const state = this.stateOf(code);
    return {
      code,
      state,
      // Solo quien ya está dentro necesita saber a qué junta volver.
      memberOfCircleId: state === 'alreadyMember' ? INVITED_CIRCLE_ID : null,
      circle: state === 'open' ? await this.offer(signal) : null,
    };
  }

  async accept(
    code: string,
    request: { position: number; termsVersion: string },
    idempotencyKey: string,
  ): Promise<JoinedCircle> {
    await simulateLatency(this.latencyMs);
    const state = this.stateOf(code);
    // Los cuatro motivos, antes de tocar nada: la invitación ya no sirve.
    this.refuseIfNotUsable(state);
    if (state === 'full') {
      // Como el backend: aquí no se empareja ni se crea ninguna junta.
      throw new AppError('conflict', 'No free turns left', { code: 'SLOT_TAKEN' });
    }
    if (state === 'alreadyStarted') {
      throw new AppError('conflict', 'Circle already started', {
        code: 'CIRCLE_ALREADY_STARTED',
      });
    }
    const joined = await this.membership.join(
      {
        circleId: INVITED_CIRCLE_ID,
        payout: this.payout,
        months: this.turns,
        position: request.position,
        cadence: 'monthly',
        termsVersion: request.termsVersion,
      },
      idempotencyKey,
    );
    // Se consume después porque el falso no tiene carrera que perder; el orden del backend
    // (consumir y luego unirse) importa cuando hay dos peticiones, y aquí solo hay una.
    this.consume(code, 'alreadyMember');
    return joined;
  }

  async decline(code: string): Promise<void> {
    await simulateLatency(this.latencyMs);
    const state = this.stateOf(code);
    // Rechazar una vencida se admite, igual que en el backend: la persona contestó.
    this.refuseIfNotUsable(state === 'expired' ? 'open' : state);
    this.consume(code, 'declined');
  }

  /** El estado de un código: lo sembrado, lo emitido por `issue`, o no existe. */
  private stateOf(code: string): InvitationPreviewState {
    const normalized = code.trim().toUpperCase();
    const outcome = this.outcomes.get(normalized);
    if (outcome) return outcome;
    const seeded = SEEDED[normalized];
    if (seeded) return seeded;
    for (const invitations of this.byCircle.values()) {
      const issued = invitations.find((one) => one.code === normalized);
      if (!issued) continue;
      if (issued.status === 'pending') return 'open';
      if (issued.status === 'accepted') return 'alreadyMember';
      return issued.status === 'declined' ? 'declined' : 'revoked';
    }
    throw new AppError('not_found', 'Invitation not found', { code: 'INVITATION_NOT_FOUND' });
  }

  private refuseIfNotUsable(state: InvitationPreviewState): void {
    const reason = REASON_BY_STATE[state];
    if (!reason) return;
    throw new AppError('conflict', 'Invitation is no longer usable', {
      code: 'INVITATION_NOT_USABLE',
      fieldErrors: { reason },
    });
  }

  /** Deja el código sin servir, tanto si venía sembrado como si lo emitió esta sesión. */
  private consume(code: string, outcome: 'alreadyMember' | 'declined'): void {
    const normalized = code.trim().toUpperCase();
    this.outcomes.set(normalized, outcome);
    for (const [circleId, invitations] of this.byCircle) {
      if (!invitations.some((one) => one.code === normalized)) continue;
      this.byCircle.set(
        circleId,
        invitations.map((one) =>
          one.code === normalized
            ? { ...one, status: outcome === 'declined' ? 'declined' : 'accepted' }
            : one,
        ),
      );
    }
  }

  /** Las condiciones de la junta sembrada, en la misma forma que al unirse. */
  private async offer(signal?: AbortSignal): Promise<SlotsQuote> {
    return this.quote.listSlots({
      payout: this.payout,
      turns: INVITED_TURNS,
      cadence: 'monthly',
      circleId: INVITED_CIRCLE_ID,
      signal,
    });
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
