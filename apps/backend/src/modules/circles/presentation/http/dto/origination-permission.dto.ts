import { ApiProperty } from '@nestjs/swagger';

import { type OriginationPermissionsView } from '../../../application/use-cases/get-origination-permission.use-case';
import {
  ORIGINATOR_RESTRICTIONS,
  type OriginatorRestriction,
} from '../../../domain/services/originator-policy';

/**
 * El permiso de una clase de junta.
 *
 * Los nombres son los de los turnos (`allowed`, `notAllowedReason`) y no otros: es el mismo patrón
 * que `SLOT_NOT_ALLOWED` estableció en COPAYNI-60 y la app ya sabe leerlo. Dos vocabularios para
 * la misma idea obligarían a escribir dos veces la pantalla que dice «todavía no».
 */
export class OriginationPermissionResponse {
  @ApiProperty({ description: 'true si hoy se puede abrir una junta de esta clase' })
  allowed!: boolean;

  @ApiProperty({
    enum: ORIGINATOR_RESTRICTIONS,
    nullable: true,
    description:
      'El primer requisito que no se cumple, o null si se cumplen todos. ' +
      'clean_record_required: ya lo expulsaron de una junta, y esperar no lo arregla. ' +
      'payment_history_required: le faltan cuotas consecutivas pagadas sin mora. ' +
      'completed_circle_required: le falta terminar una junta sin ser expulsado',
  })
  notAllowedReason!: OriginatorRestriction | null;

  @ApiProperty({
    example: 6,
    nullable: true,
    description:
      'El umbral que pide la regla, en la unidad del motivo (cuotas, juntas terminadas o ' +
      'expulsiones toleradas); null cuando no falta nada',
  })
  required!: number | null;

  @ApiProperty({
    example: 4,
    nullable: true,
    description: 'Lo que la persona tiene hoy, en la misma unidad; null cuando no falta nada',
  })
  current!: number | null;
}

/** Contrato `GET /v1/circles/origination` (docs/api/circles.md). */
export class OriginationPermissionsResponse {
  @ApiProperty({
    type: OriginationPermissionResponse,
    description: 'Abrir una junta que entra en el emparejamiento y en las recomendadas',
  })
  public!: OriginationPermissionResponse;

  @ApiProperty({
    type: OriginationPermissionResponse,
    description: 'Abrir una junta a la que solo se entra por invitación (COPAYNI-161)',
  })
  private!: OriginationPermissionResponse;

  static from(view: OriginationPermissionsView): OriginationPermissionsResponse {
    const permission = ({
      allowed,
      reason,
      required,
      current,
    }: OriginationPermissionsView['public']): OriginationPermissionResponse => ({
      allowed,
      notAllowedReason: reason,
      required,
      current,
    });
    return { public: permission(view.public), private: permission(view.private) };
  }
}
