import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

import {
  INVITATION_PREVIEW_STATES,
  type InvitationPreview,
  type InvitationPreviewState,
} from '../../../application/use-cases/circle-invitation-entry.use-cases';
import { SlotsResponse } from './slots.dto';

export class AcceptInvitationRequest {
  @ApiProperty({
    example: 3,
    description:
      'Turno elegido entre los que la invitación ofreció: 1 = cobra el primer turno. No se ' +
      'mandan las condiciones de la junta, que son las suyas y no las elige quien entra',
  })
  @IsInt()
  @Min(1)
  @Max(120)
  position!: number;

  @ApiProperty({
    example: '2026-11',
    description: 'Versión de los términos aceptada al confirmar (termsVersion de join-config)',
  })
  @IsString()
  @Matches(/^[\w.-]{1,32}$/)
  termsVersion!: string;
}

/** Contrato `GET /v1/invitations/:code` (docs/api/circles.md). */
export class InvitationPreviewResponse {
  @ApiProperty({
    enum: INVITATION_PREVIEW_STATES,
    description:
      'Qué dibujar (COPAYNI-162). "open" es el único con condiciones. "already_member" es que ' +
      'ya estás dentro de esa junta —usaste esta invitación, o entraste por otro camino— y trae ' +
      'memberOfCircleId. "already_used" es que entró otra persona con ella; "revoked", que quien ' +
      'invitó la anuló; "declined", que se rechazó; "expired", que la junta ya arrancó. ' +
      '"already_started" se ve solo el día del arranque: la invitación sirve y ya no hay dónde ' +
      'entrar. "full" es que los turnos se agotaron, y entonces no se empareja ni se crea nada',
  })
  state!: InvitationPreviewState;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'La junta en la que ya estás, con state "already_member"; null en los demás',
  })
  memberOfCircleId!: string | null;

  @ApiProperty({
    type: SlotsResponse,
    nullable: true,
    description:
      'Las condiciones reales, solo con state "open"; null en los demás. Es la misma forma que ' +
      'GET /v1/circles/slots, con sus turnos, sus cuotas, sus fechas de cobro y lo que la regla ' +
      'de confianza permite a quien mira: lo que hay que ver antes de aceptar es lo mismo que ' +
      'antes de unirse. match es siempre "exact", porque la invitación nombra su junta',
  })
  circle!: SlotsResponse | null;

  static from(preview: InvitationPreview): InvitationPreviewResponse {
    return {
      state: preview.state,
      memberOfCircleId: preview.memberOfCircleId,
      circle: preview.offer && SlotsResponse.from(preview.offer),
    };
  }
}
