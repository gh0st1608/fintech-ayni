import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';

import { LocalDate } from '../../../../../shared/domain/value-objects/local-date';
import {
  isUuid,
  PG_UNIQUE_VIOLATION,
  violatedConstraint,
} from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type CircleInvitationsPort,
  InvitationCodeTakenError,
} from '../../../application/ports/circle-invitations.port';
import { CircleInvitation } from '../../../domain/entities/circle-invitation';
import { CircleInvitationEntity } from './circle-invitation.entity';

/** Una fila con la fecha de arranque de su junta, que es la caducidad de la invitación. */
interface InvitationRow extends CircleInvitationEntity {
  expiresOn: string;
}

function toInvitation(row: InvitationRow): CircleInvitation {
  return CircleInvitation.restore({
    id: row.id,
    circleId: row.circleId,
    code: row.code,
    label: row.label,
    invitedBy: row.invitedBy,
    createdAt: row.createdAt,
    expiresOn: LocalDate.parse(row.expiresOn),
    revokedAt: row.revokedAt,
    acceptedBy: row.acceptedBy,
    acceptedAt: row.acceptedAt,
  });
}

/**
 * `CircleInvitationsPort` sobre PostgreSQL.
 *
 * Cada lectura trae la fecha de arranque de la junta en la misma consulta, porque la caducidad no
 * está en la fila: es `circles.starts_on`, y leerla aparte permitiría responder con la caducidad
 * de un momento y la invitación de otro.
 */
@Injectable()
export class TypeOrmCircleInvitationsRepository implements CircleInvitationsPort {
  constructor(
    @InjectRepository(CircleInvitationEntity)
    private readonly invitations: Repository<CircleInvitationEntity>,
  ) {}

  async issue(invitation: CircleInvitation): Promise<void> {
    try {
      await this.invitations.insert({
        id: invitation.id,
        circleId: invitation.circleId,
        code: invitation.code,
        label: invitation.label,
        invitedBy: invitation.invitedBy,
        createdAt: invitation.createdAt,
        revokedAt: null,
        acceptedBy: null,
        acceptedAt: null,
      });
    } catch (error) {
      /*
       * Cualquier violación de unicidad en esta tabla es el código repetido: es el único índice
       * único que una inserción puede violar, porque el otro solo cubre las ya aceptadas.
       */
      if (violatedConstraint(error, PG_UNIQUE_VIOLATION) !== undefined) {
        throw new InvitationCodeTakenError();
      }
      throw error;
    }
  }

  async ofCircle(circleId: string): Promise<CircleInvitation[]> {
    if (!isUuid(circleId)) return [];
    const rows = await this.rowsWhere('i.circle_id = $1', [circleId], 'ORDER BY i.created_at DESC');
    return rows.map(toInvitation);
  }

  async byId(circleId: string, invitationId: string): Promise<CircleInvitation | null> {
    if (!isUuid(circleId) || !isUuid(invitationId)) return null;
    const rows = await this.rowsWhere('i.circle_id = $1 AND i.id = $2', [circleId, invitationId]);
    return rows.length ? toInvitation(rows[0]!) : null;
  }

  async byCode(code: string): Promise<CircleInvitation | null> {
    const rows = await this.rowsWhere('i.code = $1', [code]);
    return rows.length ? toInvitation(rows[0]!) : null;
  }

  async revoke(invitationId: string, at: Date): Promise<boolean> {
    if (!isUuid(invitationId)) return false;
    const result = await this.invitations.update(
      { id: invitationId, revokedAt: IsNull(), acceptedAt: IsNull() },
      { revokedAt: at },
    );
    return (result.affected ?? 0) > 0;
  }

  private async rowsWhere(
    where: string,
    parameters: unknown[],
    order = '',
  ): Promise<InvitationRow[]> {
    const rows = await this.invitations.query<Record<string, unknown>[]>(
      `SELECT i.id, i.circle_id, i.code, i.label, i.invited_by, i.created_at, i.revoked_at,
              i.accepted_by, i.accepted_at, to_char(c.starts_on, 'YYYY-MM-DD') AS expires_on
         FROM circle_invitations i
         JOIN circles c ON c.id = i.circle_id
        WHERE ${where}
        ${order}`,
      parameters,
    );
    return rows.map((row) => ({
      id: row.id as string,
      circleId: row.circle_id as string,
      code: row.code as string,
      label: row.label as string,
      invitedBy: row.invited_by as string,
      createdAt: row.created_at as Date,
      revokedAt: (row.revoked_at as Date | null) ?? null,
      acceptedBy: (row.accepted_by as string | null) ?? null,
      acceptedAt: (row.accepted_at as Date | null) ?? null,
      expiresOn: row.expires_on as string,
    }));
  }
}
