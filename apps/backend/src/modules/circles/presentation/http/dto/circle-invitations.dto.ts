import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

import {
  INVITATION_LABEL_MAX_LENGTH,
  INVITATION_STATUSES,
  type InvitationStatus,
} from '../../../domain/entities/circle-invitation';
import {
  type CircleInvitationsView,
  type InvitationView,
} from '../../../application/use-cases/circle-invitations.use-cases';

export class IssueInvitationRequest {
  @ApiProperty({
    example: 'Hermano',
    maxLength: INVITATION_LABEL_MAX_LENGTH,
    description:
      'El nombre con el que quien invita reconoce a esa persona. Solo lo ve él, y puede ser un ' +
      'apodo: sirve para saber quién aceptó y quién falta, no para identificar al invitado',
  })
  @IsString()
  @Length(1, INVITATION_LABEL_MAX_LENGTH)
  label!: string;
}

export class InvitationResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    example: 'R7KQ2MXH',
    description: 'Ocho caracteres sin 0, O, 1, I ni L: se puede dictar por teléfono',
  })
  code!: string;

  @ApiProperty({ example: 'Hermano' })
  label!: string;

  @ApiProperty({
    enum: INVITATION_STATUSES,
    description:
      'pending si sirve; accepted si alguien entró con ella; revoked si la anulaste; declined si ' +
      'quien la recibió la rechazó (COPAYNI-162); expired si la junta ya empezó. expired se ' +
      'deriva, no se guarda',
  })
  status!: InvitationStatus;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ example: '2027-06-01', description: 'El día que empieza la junta' })
  expiresOn!: string;

  @ApiProperty({
    example: 'ayni://junta?code=R7KQ2MXH',
    description: 'El enlace que se comparte; lleva el código, que también se puede dictar',
  })
  link!: string;

  static from(view: InvitationView): InvitationResponse {
    return {
      id: view.id,
      code: view.code,
      label: view.label,
      status: view.status,
      createdAt: view.createdAt.toISOString(),
      expiresOn: view.expiresOn,
      link: view.link,
    };
  }
}

export class CircleInvitationsResponse {
  @ApiProperty({ type: [InvitationResponse], description: 'De la más reciente a la más antigua' })
  invitations!: InvitationResponse[];

  @ApiProperty({
    example: 4,
    description: 'Turnos que todavía no tiene nadie',
  })
  freeTurns!: number;

  @ApiProperty({
    example: 2,
    description:
      'Invitaciones vivas: ni usadas, ni anuladas, ni vencidas. Se pueden emitir más que turnos ' +
      'libres (D17, decisión 5); cuando pending supera a freeTurns, la pantalla avisa de que ' +
      'entran los primeros que acepten, y no se bloquea',
  })
  pending!: number;

  static from(view: CircleInvitationsView): CircleInvitationsResponse {
    return {
      invitations: view.invitations.map((one) => InvitationResponse.from(one)),
      freeTurns: view.freeTurns,
      pending: view.pending,
    };
  }
}

export class IssuedInvitationResponse extends InvitationResponse {
  @ApiProperty({ example: 4, description: 'Turnos que todavía no tiene nadie' })
  freeTurns!: number;

  @ApiProperty({ example: 2, description: 'Invitaciones vivas tras emitir esta' })
  pending!: number;

  static fromIssued(result: {
    invitation: InvitationView;
    freeTurns: number;
    pending: number;
  }): IssuedInvitationResponse {
    return {
      ...InvitationResponse.from(result.invitation),
      freeTurns: result.freeTurns,
      pending: result.pending,
    };
  }
}
