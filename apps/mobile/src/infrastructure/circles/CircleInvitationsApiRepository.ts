import { z } from 'zod';

import { INVITATION_STATUSES } from '@/domain/circles/CircleInvitation';
import type {
  CircleInvitation,
  CircleInvitations,
  InvitationPreview,
  InvitationPreviewState,
  IssuedInvitation,
} from '@/domain/circles/CircleInvitation';
import type { JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { CircleInvitationsRepositoryPort } from '@/domain/circles/ports/CircleInvitationsRepositoryPort';
import type { HttpClientPort } from '@/domain/shared/ports/HttpClientPort';

import { joinedCircleDto, toJoinedCircle } from './joinedCircleDto';
import { slotsDto, toSlotsQuote } from './slotsDto';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** DTO de las invitaciones (docs/api/circles.md, COPAYNI-161). */
const invitationDto = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  label: z.string().min(1),
  status: z.enum(INVITATION_STATUSES),
  createdAt: z.iso.datetime({ offset: true }),
  expiresOn: z.string().regex(DATE),
  link: z.string().min(1),
});

const issuedDto = invitationDto.extend({
  freeTurns: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
});

const invitationsDto = z.object({
  invitations: z.array(invitationDto),
  freeTurns: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
});

/**
 * Los ocho estados del lado de quien recibió la invitación (COPAYNI-162).
 *
 * El mapa no tiene valor por omisión: un estado que el servidor añadiera y la app no conociera
 * falla al parsear, en lugar de dibujarse como otro. Es dinero y es una puerta: dibujar un
 * `revoked` desconocido como `open` ofrecería entrar a una junta de la que alguien fue excluido.
 */
const PREVIEW_STATE_BY_DTO = {
  open: 'open',
  already_member: 'alreadyMember',
  already_used: 'alreadyUsed',
  revoked: 'revoked',
  declined: 'declined',
  expired: 'expired',
  already_started: 'alreadyStarted',
  full: 'full',
} as const satisfies Record<string, InvitationPreviewState>;

/** DTO de GET /invitations/:code (docs/api/circles.md). */
const previewDto = z.object({
  state: z.enum(Object.keys(PREVIEW_STATE_BY_DTO) as [keyof typeof PREVIEW_STATE_BY_DTO]),
  memberOfCircleId: z.string().min(1).nullable().optional(),
  circle: slotsDto.nullable(),
});

type InvitationDto = z.infer<typeof invitationDto>;

const toInvitation = (dto: InvitationDto): CircleInvitation => ({
  id: dto.id,
  code: dto.code,
  label: dto.label,
  status: dto.status,
  createdAt: new Date(dto.createdAt),
  expiresOn: dto.expiresOn,
  link: dto.link,
});

/**
 * Adaptador HTTP de las invitaciones a una junta privada (COPAYNI-161).
 *
 * El enlace llega hecho del servidor y no se arma aquí: su base es un parámetro de negocio
 * (`CIRCLE_INVITE_LINK_BASE_URL`), y componerlo en la app obligaría a publicar una versión nueva
 * cada vez que cambiara.
 */
export class CircleInvitationsApiRepository implements CircleInvitationsRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  async issue(circleId: string, label: string): Promise<IssuedInvitation> {
    const dto = await this.http.post(`/circles/${circleId}/invitations`, {
      body: { label },
      parse: (data) => issuedDto.parse(data),
    });
    return {
      invitation: toInvitation(dto),
      freeTurns: dto.freeTurns,
      pending: dto.pending,
    };
  }

  async listOf(circleId: string, signal?: AbortSignal): Promise<CircleInvitations> {
    const dto = await this.http.get(`/circles/${circleId}/invitations`, {
      signal,
      parse: (data) => invitationsDto.parse(data),
    });
    return {
      invitations: dto.invitations.map(toInvitation),
      freeTurns: dto.freeTurns,
      pending: dto.pending,
    };
  }

  async revoke(circleId: string, invitationId: string): Promise<void> {
    await this.http.delete(`/circles/${circleId}/invitations/${invitationId}`);
  }

  async preview(code: string, signal?: AbortSignal): Promise<InvitationPreview> {
    const dto = await this.http.get(`/invitations/${code}`, {
      signal,
      parse: (data) => previewDto.parse(data),
    });
    return {
      code,
      state: PREVIEW_STATE_BY_DTO[dto.state],
      memberOfCircleId: dto.memberOfCircleId ?? null,
      // Los turnos solo vienen con `open`; en los demás estados no hay nada que decidir.
      circle: dto.circle ? toSlotsQuote(dto.circle) : null,
    };
  }

  async accept(
    code: string,
    request: { position: number; termsVersion: string },
    idempotencyKey: string,
  ): Promise<JoinedCircle> {
    const dto = await this.http.post(`/invitations/${code}/accept`, {
      idempotencyKey,
      /*
       * Solo el turno y los términos. Las condiciones de la junta no se mandan: son las suyas,
       * quien entra no las conoce —acaba de recibir un código— y mandar otras sería la forma de
       * entrar a una junta distinta de la que le invitaron.
       */
      body: { position: request.position, termsVersion: request.termsVersion },
      parse: (data) => joinedCircleDto.parse(data),
    });
    return toJoinedCircle(dto);
  }

  async decline(code: string): Promise<void> {
    await this.http.post(`/invitations/${code}/decline`, { parse: () => null });
  }
}
