import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

import {
  APPROVAL_STATUSES,
  isLateFeeWaiver,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../../domain/staff-approval';
import { WAIVER_REASONS, type WaiverReason } from '../../../domain/services/late-fee-waiver';
import { type DelinquencyWaiver } from '../../../application/ports/delinquency-waivers.port';
import { MoneyResponse } from './join-config.response';
import { FinancePageQuery } from './admin-finance.dto';

/** `POST /admin/v1/delinquency/debts/:expulsionId/late-fee-waivers` (COPAYNI-143). */
export class ProposeLateFeeWaiverRequest {
  @ApiProperty({
    example: 1500,
    minimum: 1,
    description: 'Unidades menores. No puede superar el cargo aplicado menos lo ya condonado',
  })
  @IsInt()
  @Min(1)
  amount!: number;

  @ApiProperty({ enum: WAIVER_REASONS, description: 'Catálogo cerrado: por qué se excepciona' })
  @IsIn(WAIVER_REASONS)
  reasonCode!: WaiverReason;

  @ApiPropertyOptional({
    example: 'La pasarela devolvió timeout el 2027-04-05 a las 03:12 (ticket OPS-412)',
    description: 'Nota libre con el contexto del caso',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectLateFeeWaiverRequest {
  @ApiProperty({ example: 'El cobro sí se intentó: el fallo fue de la tarjeta' })
  @IsString()
  @Matches(/\S/, { message: 'reason no puede estar vacío' })
  @MaxLength(500)
  reason!: string;
}

export class LateFeeWaiverProposalsQuery extends FinancePageQuery {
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

class LateFeeWaiverProposalPayloadResponse {
  @ApiProperty({ format: 'uuid' })
  expulsionId!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({ enum: WAIVER_REASONS })
  reasonCode!: WaiverReason;

  @ApiProperty({ nullable: true })
  note!: string | null;
}

/** Una propuesta de condonación: la misma fila de `staff_approvals` que el resto del riel. */
export class LateFeeWaiverProposalResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: LateFeeWaiverProposalPayloadResponse,
    description:
      'Nulo si la propuesta no es una condonación. El listado filtra por acción, así que en la' +
      ' práctica no ocurre; el contrato lo admite para no mentir sobre el riel compartido',
  })
  waiver!: LateFeeWaiverProposalPayloadResponse | null;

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

  static from(approval: StaffApproval): LateFeeWaiverProposalResponse {
    const copy = (who: StaffActor): StaffActorResponse => ({
      staffId: who.staffId,
      email: who.email,
    });
    return {
      id: approval.id,
      waiver: isLateFeeWaiver(approval)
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

export class LateFeeWaiverProposalsResponse {
  @ApiProperty({ type: [LateFeeWaiverProposalResponse] })
  items!: LateFeeWaiverProposalResponse[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

/** Una condonación ya registrada, tal como la ve el detalle de la deuda. */
export class LateFeeWaiverResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'La propuesta que la autorizó' })
  approvalId!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({ enum: WAIVER_REASONS })
  reasonCode!: WaiverReason;

  @ApiProperty({ nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ nullable: true, description: 'Quién la aprobó' })
  approvedBy!: string | null;

  static from(waiver: DelinquencyWaiver): LateFeeWaiverResponse {
    return {
      id: waiver.id,
      approvalId: waiver.approvalId,
      amount: MoneyResponse.from(waiver.amount),
      reasonCode: waiver.reasonCode,
      note: waiver.note,
      createdAt: waiver.createdAt.toISOString(),
      approvedBy: waiver.approvedBy,
    };
  }
}
