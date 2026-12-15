import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { type RefundRelease } from '../../../application/ports/refund-releases.port';
import { RELEASE_REASONS, type ReleaseReason } from '../../../domain/services/refund-release';
import {
  APPROVAL_STATUSES,
  isRefundRelease,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../../domain/staff-approval';
import { FinancePageQuery } from './admin-finance.dto';
import { MoneyResponse } from './join-config.response';

/**
 * `POST /admin/v1/delinquency/debts/:expulsionId/refund-release` (COPAYNI-145).
 *
 * Sin importe: una devolución se paga entera o no se paga, y la cifra ya está calculada desde que
 * se cerró la junta, neta de la penalidad del 5 %. Dejar elegir el importe abriría una vía para
 * devolver de más sin que nadie lo llame por su nombre.
 */
export class ProposeRefundReleaseRequest {
  @ApiProperty({
    enum: RELEASE_REASONS,
    description: 'Catálogo cerrado: por qué retener esa devolución ya no tiene sentido',
  })
  @IsIn(RELEASE_REASONS)
  reasonCode!: ReleaseReason;

  @ApiPropertyOptional({
    example: 'La deuda se cerró por quita el 2027-06-02: no hay nada que esperar a cobrar',
    description: 'Nota libre con el contexto del caso',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectRefundReleaseRequest {
  @ApiProperty({ example: 'La deuda sigue viva y hay un acuerdo de pago en curso' })
  @IsString()
  @Matches(/\S/, { message: 'reason no puede estar vacío' })
  @MaxLength(500)
  reason!: string;
}

export class RefundReleaseProposalsQuery extends FinancePageQuery {
  @ApiPropertyOptional({ enum: APPROVAL_STATUSES })
  @IsOptional()
  @IsIn(APPROVAL_STATUSES)
  status?: ApprovalStatus;
}

class StaffActorResponse {
  @ApiProperty()
  staffId!: string;

  @ApiProperty({ nullable: true })
  email!: string | null;
}

class RefundReleasePayloadResponse {
  @ApiProperty({ format: 'uuid' })
  expulsionId!: string;

  @ApiProperty({ type: MoneyResponse, description: 'La devolución retenida, neta de la penalidad' })
  amount!: MoneyResponse;

  @ApiProperty({ enum: RELEASE_REASONS })
  reasonCode!: ReleaseReason;

  @ApiProperty({ nullable: true })
  note!: string | null;
}

/** Una propuesta de liberación: la misma fila de `staff_approvals` que el resto del riel. */
export class RefundReleaseProposalResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: RefundReleasePayloadResponse,
    description:
      'Nulo si la propuesta no es una liberación. El listado filtra por acción, así que en la' +
      ' práctica no ocurre; el contrato lo admite para no mentir sobre el riel compartido',
  })
  release!: RefundReleasePayloadResponse | null;

  @ApiProperty({ enum: APPROVAL_STATUSES })
  status!: ApprovalStatus;

  @ApiProperty({ type: StaffActorResponse })
  proposedBy!: StaffActorResponse;

  @ApiProperty({ type: String, format: 'date-time' })
  proposedAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ type: StaffActorResponse, nullable: true })
  decidedBy!: StaffActorResponse | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt!: string | null;

  @ApiProperty({ nullable: true, description: 'Motivo del rechazo' })
  decisionReason!: string | null;

  static from(approval: StaffApproval): RefundReleaseProposalResponse {
    const copy = (who: StaffActor): StaffActorResponse => ({
      staffId: who.staffId,
      email: who.email,
    });
    return {
      id: approval.id,
      release: isRefundRelease(approval)
        ? {
            expulsionId: approval.payload.expulsionId,
            amount: { amount: approval.payload.amount, currency: approval.payload.currency },
            reasonCode: approval.payload.reasonCode,
            note: approval.payload.note,
          }
        : null,
      status: approval.status,
      proposedBy: copy(approval.proposedBy),
      proposedAt: approval.proposedAt.toISOString(),
      expiresAt: approval.expiresAt.toISOString(),
      decidedBy: approval.decidedBy ? copy(approval.decidedBy) : null,
      decidedAt: approval.decidedAt?.toISOString() ?? null,
      decisionReason: approval.decisionReason,
    };
  }
}

export class RefundReleaseProposalsResponse {
  @ApiProperty({ type: [RefundReleaseProposalResponse] })
  items!: RefundReleaseProposalResponse[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

/** Una liberación ya registrada, tal como la ve el detalle de la deuda. */
export class RefundReleaseResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'La propuesta que la autorizó' })
  approvalId!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({ enum: RELEASE_REASONS })
  reasonCode!: ReleaseReason;

  @ApiProperty({ nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ nullable: true, description: 'Quién la aprobó' })
  approvedBy!: string | null;

  static from(release: RefundRelease): RefundReleaseResponse {
    return {
      id: release.id,
      approvalId: release.approvalId,
      amount: MoneyResponse.from(release.amount),
      reasonCode: release.reasonCode,
      note: release.note,
      createdAt: release.createdAt.toISOString(),
      approvedBy: release.approvedBy,
    };
  }
}
