import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { type ExpulsionReversal } from '../../../application/ports/expulsion-reversals.port';
import { REVERSAL_REASONS, type ReversalReason } from '../../../domain/services/expulsion-reversal';
import {
  APPROVAL_STATUSES,
  isExpulsionReversal,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../../domain/staff-approval';
import { FinancePageQuery } from './admin-finance.dto';
import { MoneyResponse } from './join-config.response';

/**
 * `POST /admin/v1/delinquency/expulsions/:expulsionId/reversal` (COPAYNI-146).
 *
 * Sin importes ni efectos que elegir: lo que se deshace lo determina la expulsión. Lo único que
 * aporta quien propone es por qué esa expulsión no debió ocurrir.
 */
export class ProposeExpulsionReversalRequest {
  @ApiProperty({
    enum: REVERSAL_REASONS,
    description: 'Catálogo cerrado: por qué el fallo de cobro no fue del miembro',
  })
  @IsIn(REVERSAL_REASONS)
  reasonCode!: ReversalReason;

  @ApiPropertyOptional({
    example: 'Caída de Mercado Pago del 2027-03-01 al 03: ticket INC-4821',
    description: 'Nota libre con el contexto del caso',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectExpulsionReversalRequest {
  @ApiProperty({ example: 'El cobro sí se intentó tres veces y la tarjeta los rechazó' })
  @IsString()
  @Matches(/\S/, { message: 'reason no puede estar vacío' })
  @MaxLength(500)
  reason!: string;
}

export class ExpulsionReversalProposalsQuery extends FinancePageQuery {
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

class ExpulsionReversalPayloadResponse {
  @ApiProperty({ format: 'uuid' })
  expulsionId!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'La cuota que causó la expulsión, que volverá a ser cobrable',
  })
  installmentId!: string;

  @ApiProperty({ enum: REVERSAL_REASONS })
  reasonCode!: ReversalReason;

  @ApiProperty({ nullable: true })
  note!: string | null;
}

/** Una propuesta de reversión: la misma fila de `staff_approvals` que el resto del riel. */
export class ExpulsionReversalProposalResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: ExpulsionReversalPayloadResponse,
    description:
      'Nulo si la propuesta no es una reversión. El listado filtra por acción, así que en la' +
      ' práctica no ocurre; el contrato lo admite para no mentir sobre el riel compartido',
  })
  reversal!: ExpulsionReversalPayloadResponse | null;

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

  static from(approval: StaffApproval): ExpulsionReversalProposalResponse {
    const copy = (who: StaffActor): StaffActorResponse => ({
      staffId: who.staffId,
      email: who.email,
    });
    return {
      id: approval.id,
      reversal: isExpulsionReversal(approval)
        ? {
            expulsionId: approval.payload.expulsionId,
            installmentId: approval.payload.installmentId,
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

export class ExpulsionReversalProposalsResponse {
  @ApiProperty({ type: [ExpulsionReversalProposalResponse] })
  items!: ExpulsionReversalProposalResponse[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

/** Una reversión ya aplicada, tal como la ve el detalle de la deuda. */
export class ExpulsionReversalResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'La propuesta que la autorizó' })
  approvalId!: string;

  @ApiProperty({ format: 'uuid', description: 'La cuota que volvió a ser cobrable' })
  installmentId!: string;

  @ApiProperty({ enum: REVERSAL_REASONS })
  reasonCode!: ReversalReason;

  @ApiProperty({ nullable: true })
  note!: string | null;

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'La retención que se le devolvió; nulo si no había cobrado su pozo',
  })
  retentionReturned!: MoneyResponse | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ nullable: true, description: 'Quién la aprobó' })
  approvedBy!: string | null;

  static from(reversal: ExpulsionReversal): ExpulsionReversalResponse {
    return {
      id: reversal.id,
      approvalId: reversal.approvalId,
      installmentId: reversal.installmentId,
      reasonCode: reversal.reasonCode,
      note: reversal.note,
      retentionReturned: reversal.retentionReturned
        ? MoneyResponse.from(reversal.retentionReturned)
        : null,
      createdAt: reversal.createdAt.toISOString(),
      approvedBy: reversal.approvedBy,
    };
  }
}
