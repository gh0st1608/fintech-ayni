import { z } from 'zod';

import { INVITATION_STATUSES } from '@/domain/circles/CircleInvitation';
import type {
  CircleInvitation,
  CircleInvitations,
  IssuedInvitation,
} from '@/domain/circles/CircleInvitation';
import type { CircleInvitationsRepositoryPort } from '@/domain/circles/ports/CircleInvitationsRepositoryPort';
import type { HttpClientPort } from '@/domain/shared/ports/HttpClientPort';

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
}
