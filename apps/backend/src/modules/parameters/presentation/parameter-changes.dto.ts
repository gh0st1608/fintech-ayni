import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

import {
  APPROVAL_STATUSES,
  type ApprovalStatus,
  isParameterVersion,
  type StaffActor,
  type StaffApproval,
} from '../../circles/domain/staff-approval';
import {
  type ChangeImpact,
  type HistoryEntryKind,
  type HistoryEntryState,
} from '../application/parameter-changes.use-cases';
import { RETROACTIVITY_GROUPS, type RetroactivityGroup } from '../domain/catalog';

const DECIDABLE = ['pending', 'approved', 'rejected', 'expired'] as const;

export class ProposeParameterChangeRequest {
  @ApiProperty({ example: '250', description: 'Texto canónico, igual que la variable de entorno' })
  @IsString()
  @Length(1, 500)
  value!: string;

  @ApiProperty({ example: '2026-12-15', description: 'Desde cuándo rige; nunca hoy ni antes' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom debe ser YYYY-MM-DD' })
  effectiveFrom!: string;

  @ApiProperty({ minLength: 10, maxLength: 500 })
  @IsString()
  @Length(10, 500)
  reason!: string;
}

export class PreviewParameterChangeRequest {
  @ApiProperty({ example: '250' })
  @IsString()
  @Length(1, 500)
  value!: string;
}

export class RejectParameterChangeRequest {
  @ApiProperty({ minLength: 10, maxLength: 500 })
  @IsString()
  @Length(10, 500)
  reason!: string;
}

/** Qué valor regía un día concreto (COPAYNI-140): es como llega la pregunta en una auditoría. */
export class ParameterHistoryQuery {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Fecha de negocio contra la que se decide qué versión rige; por omisión, hoy',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'asOf debe ser YYYY-MM-DD' })
  asOf?: string;
}

export class ParameterProposalsQuery {
  @ApiPropertyOptional({ enum: DECIDABLE })
  @IsOptional()
  @IsIn(DECIDABLE)
  status?: ApprovalStatus;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;
}

class ChangeImpactResponse {
  @ApiProperty({ enum: RETROACTIVITY_GROUPS })
  group!: RetroactivityGroup;

  @ApiProperty({ description: 'Cosas ya existentes que el cambio alcanzaría' })
  reached!: number;

  @ApiProperty({ description: 'El universo en el que se cuenta' })
  outOf!: number;

  @ApiProperty()
  explanation!: string;

  @ApiProperty({ type: [String], description: 'Valores que dejarían de ofrecerse' })
  removed!: string[];

  @ApiProperty({ type: [String] })
  added!: string[];
}

class StaffActorResponse {
  @ApiProperty()
  staffId!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  email!: string | null;
}

export class ParameterProposalResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  parameterKey!: string;

  @ApiProperty({ description: 'Texto canónico propuesto' })
  value!: string;

  @ApiProperty({ example: '2026-12-15' })
  effectiveFrom!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ enum: APPROVAL_STATUSES })
  status!: ApprovalStatus;

  @ApiProperty({ type: StaffActorResponse })
  proposedBy!: StaffActorResponse;

  @ApiProperty()
  proposedAt!: string;

  @ApiProperty()
  expiresAt!: string;

  @ApiPropertyOptional({ nullable: true, type: StaffActorResponse })
  decidedBy!: StaffActorResponse | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  decidedAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  decisionReason!: string | null;

  static from(approval: StaffApproval): ParameterProposalResponse {
    if (!isParameterVersion(approval)) {
      // El listado y las decisiones filtran por acción; llegar aquí sería un defecto.
      throw new Error('La propuesta no es un cambio de parámetro');
    }
    const copy = (who: StaffActor): StaffActorResponse => ({
      staffId: who.staffId,
      email: who.email,
    });
    return {
      id: approval.id,
      parameterKey: approval.payload.parameterKey,
      value: approval.payload.value,
      effectiveFrom: approval.payload.effectiveFrom,
      reason: approval.payload.reason,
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

export class ProposeParameterChangeResponse {
  @ApiProperty({ type: ParameterProposalResponse })
  proposal!: ParameterProposalResponse;

  @ApiProperty({ type: ChangeImpactResponse })
  impact!: ChangeImpactResponse;
}

class InvariantViolationResponse {
  @ApiProperty({ description: 'La regla incumplida, nombrando los valores en conflicto' })
  invariant!: string;

  @ApiProperty({ type: [String] })
  keys!: string[];
}

export class PreviewParameterChangeResponse {
  @ApiProperty({ type: ChangeImpactResponse })
  impact!: ChangeImpactResponse;

  @ApiProperty({
    type: [InvariantViolationResponse],
    description: 'Vacío si el cambio es publicable. No bloquea la vista previa: la informa',
  })
  violations!: InvariantViolationResponse[];
}

export class ParameterProposalsResponse {
  @ApiProperty({ type: [ParameterProposalResponse] })
  items!: ParameterProposalResponse[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor!: string | null;
}

export class ParameterVersionHistoryEntry {
  @ApiProperty({
    enum: ['published', 'rejected'],
    description:
      'Una rechazada nunca llegó a regir, y aparece porque explica qué se decidió no cambiar',
  })
  kind!: HistoryEntryKind;

  @ApiProperty({
    enum: ['effective', 'superseded', 'scheduled', 'rejected'],
    description: 'scheduled todavía no entró: sin esto el historial la mostraría como vigente',
  })
  state!: HistoryEntryState;

  @ApiProperty({ example: '2026-12-15' })
  effectiveFrom!: string;

  @ApiProperty()
  value!: string;

  @ApiProperty()
  proposedBy!: string;

  @ApiProperty({ description: 'Quién aprobó, o quién rechazó' })
  decidedBy!: string;

  @ApiProperty()
  reason!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  rejectionReason!: string | null;

  @ApiProperty({ description: 'Cuándo se decidió: la publicación o el rechazo' })
  at!: string;
}

export class ParameterVersionHistoryResponse {
  @ApiProperty({ type: [ParameterVersionHistoryEntry], description: 'De la más reciente' })
  items!: ParameterVersionHistoryEntry[];
}

export const toImpactResponse = (impact: ChangeImpact): ChangeImpactResponse => ({ ...impact });
