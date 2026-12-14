import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

import { type DebtWriteOff } from '../../../application/ports/debt-writeoffs.port';
import { WRITE_OFF_REASONS, type WriteOffReason } from '../../../domain/services/debt-writeoff';
import {
  APPROVAL_STATUSES,
  isDebtWriteOff,
  type ApprovalStatus,
  type StaffActor,
  type StaffApproval,
} from '../../../domain/staff-approval';
import { FinancePageQuery } from './admin-finance.dto';
import { MoneyResponse } from './join-config.response';

/** `POST /admin/v1/delinquency/debts/:expulsionId/write-offs` (COPAYNI-144). */
export class ProposeDebtWriteOffRequest {
  @ApiProperty({
    example: 150_000,
    minimum: 1,
    description:
      'Unidades menores. No puede superar el saldo pendiente ni lo que el piso del 5 % permite',
  })
  @IsInt()
  @Min(1)
  amount!: number;

  @ApiProperty({
    enum: WRITE_OFF_REASONS,
    description: 'Catálogo cerrado: por qué esa deuda no se va a cobrar',
  })
  @IsIn(WRITE_OFF_REASONS)
  reasonCode!: WriteOffReason;

  @ApiPropertyOptional({
    example: 'Tres intentos de contacto sin respuesta entre el 2027-05-02 y el 2027-06-10',
    description: 'Nota libre con el contexto del caso',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectDebtWriteOffRequest {
  @ApiProperty({ example: 'Hay un teléfono nuevo verificado: la gestión de cobro sigue' })
  @IsString()
  @Matches(/\S/, { message: 'reason no puede estar vacío' })
  @MaxLength(500)
  reason!: string;
}

export class DebtWriteOffProposalsQuery extends FinancePageQuery {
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

class DebtWriteOffPayloadResponse {
  @ApiProperty({ format: 'uuid' })
  expulsionId!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({ enum: WRITE_OFF_REASONS })
  reasonCode!: WriteOffReason;

  @ApiProperty({ nullable: true })
  note!: string | null;
}

/** Una propuesta de quita: la misma fila de `staff_approvals` que el resto del riel. */
export class DebtWriteOffProposalResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: DebtWriteOffPayloadResponse,
    description:
      'Nulo si la propuesta no es una quita. El listado filtra por acción, así que en la práctica' +
      ' no ocurre; el contrato lo admite para no mentir sobre el riel compartido',
  })
  writeOff!: DebtWriteOffPayloadResponse | null;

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

  static from(approval: StaffApproval): DebtWriteOffProposalResponse {
    const copy = (who: StaffActor): StaffActorResponse => ({
      staffId: who.staffId,
      email: who.email,
    });
    return {
      id: approval.id,
      writeOff: isDebtWriteOff(approval)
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

export class DebtWriteOffProposalsResponse {
  @ApiProperty({ type: [DebtWriteOffProposalResponse] })
  items!: DebtWriteOffProposalResponse[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;
}

/** Una quita ya registrada, tal como la ve el detalle de la deuda. */
export class DebtWriteOffResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'La propuesta que la autorizó' })
  approvalId!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({ enum: WRITE_OFF_REASONS })
  reasonCode!: WriteOffReason;

  @ApiProperty({ nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ nullable: true, description: 'Quién la aprobó' })
  approvedBy!: string | null;

  static from(writeOff: DebtWriteOff): DebtWriteOffResponse {
    return {
      id: writeOff.id,
      approvalId: writeOff.approvalId,
      amount: MoneyResponse.from(writeOff.amount),
      reasonCode: writeOff.reasonCode,
      note: writeOff.note,
      createdAt: writeOff.createdAt.toISOString(),
      approvedBy: writeOff.approvedBy,
    };
  }
}
