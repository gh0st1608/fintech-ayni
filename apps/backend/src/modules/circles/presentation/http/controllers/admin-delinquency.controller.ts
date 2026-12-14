import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { type StaffRole } from '../../../../../shared/application/ports/staff-authenticator.port';
import { ValidationError } from '../../../../../shared/errors/app-error';
import { Public } from '../../../../../shared/presentation/decorators/public.decorator';
import { RequireStaff, StaffGuard } from '../../../../../shared/presentation/guards/staff.guard';
import {
  DELINQUENCY_VIEWS,
  type DebtDetail,
  type DelinquencyItem,
  type DelinquencyView,
  GetDebtDetailUseCase,
  ListDelinquencyUseCase,
} from '../../../application/use-cases/admin-delinquency.use-cases';
import { type DebtInstallment } from '../../../domain/services/debt-breakdown';
import { MoneyResponse } from '../dto/join-config.response';

/** Quién sigue la mora: finanzas cobra y operaciones atiende (docs/backoffice-plan.md §5). */
const DELINQUENCY_READERS: readonly StaffRole[] = ['finance', 'operations', 'super_admin'];
const DEFAULT_PAGE_SIZE = 25;

export class DelinquencyQuery {
  @ApiProperty({ enum: DELINQUENCY_VIEWS })
  @IsIn(DELINQUENCY_VIEWS)
  view!: DelinquencyView;

  @ApiPropertyOptional({ description: 'nextCursor de la página anterior' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

class DelinquencyMemberResponse {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ nullable: true, example: 'Juana P.', description: 'Enmascarado' })
  name!: string | null;
}

export class DelinquencyItemResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  circleId!: string;

  @ApiProperty({ type: DelinquencyMemberResponse })
  member!: DelinquencyMemberResponse;

  @ApiProperty({ example: '2026-12' })
  period!: string;

  @ApiProperty({ example: '2026-12-01', description: 'Vencimiento o fecha de expulsión' })
  date!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, nullable: true })
  lateFee!: MoneyResponse | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  settledAt!: string | null;

  @ApiProperty({ nullable: true, example: '2026-12-04' })
  graceEndsOn!: string | null;

  static from(item: DelinquencyItem): DelinquencyItemResponse {
    return {
      id: item.id,
      circleId: item.circleId,
      member: item.member,
      period: item.period,
      date: item.date,
      amount: MoneyResponse.from(item.amount),
      lateFee: item.lateFee ? MoneyResponse.from(item.lateFee) : null,
      settledAt: item.settledAt?.toISOString() ?? null,
      graceEndsOn: item.graceEndsOn,
    };
  }
}

export class DelinquencyResponse {
  @ApiProperty({ type: [DelinquencyItemResponse] })
  items!: DelinquencyItemResponse[];

  @ApiProperty({ nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ type: [MoneyResponse], description: 'Pendiente (monto más cargo) por moneda' })
  pending!: MoneyResponse[];
}

class DebtInstallmentResponse {
  @ApiProperty({ example: 4, description: 'Ordinal del turno, no un mes' })
  turn!: number;

  @ApiProperty({ example: 'Mes 4 · 2027-04-01', description: 'En la unidad de la cadencia' })
  label!: string;

  @ApiProperty({ example: '2027-04-01' })
  dueOn!: string;

  @ApiProperty({ type: MoneyResponse })
  amount!: MoneyResponse;

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'Solo la que causó la expulsión',
  })
  lateFee!: MoneyResponse | null;

  static from(installment: DebtInstallment): DebtInstallmentResponse {
    return {
      turn: installment.turn,
      label: installment.label,
      dueOn: installment.dueOn,
      amount: MoneyResponse.from(installment.amount),
      lateFee: installment.lateFee ? MoneyResponse.from(installment.lateFee) : null,
    };
  }
}

class DebtBreakdownResponse {
  @ApiProperty({ type: [DebtInstallmentResponse], description: 'Vencidas al expulsar' })
  overdue!: DebtInstallmentResponse[];

  @ApiProperty({ type: [DebtInstallmentResponse], description: 'Que aún no vencían' })
  upcoming!: DebtInstallmentResponse[];

  @ApiProperty({ type: MoneyResponse })
  overdueSubtotal!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse })
  upcomingSubtotal!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, description: 'Capital, sin el cargo y ya sin la retención' })
  principal!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, description: 'Cargo por mora, aparte del capital' })
  lateFee!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, description: 'Retención que fue al fondo (COPAYNI-60)' })
  retention!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, description: 'principal + lateFee' })
  total!: MoneyResponse;
}

export class DebtDetailResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  circleId!: string;

  @ApiProperty({ type: DelinquencyMemberResponse })
  member!: DelinquencyMemberResponse;

  @ApiProperty({ example: '2027-04' })
  period!: string;

  @ApiProperty({ example: '2027-04-05' })
  expelledOn!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  settledAt!: string | null;

  @ApiProperty({ type: MoneyResponse, description: 'El total guardado; no cambia' })
  total!: MoneyResponse;

  @ApiProperty({
    type: DebtBreakdownResponse,
    nullable: true,
    description: 'null si no se pudo recomponer de forma que sume el total',
  })
  breakdown!: DebtBreakdownResponse | null;

  static from(detail: DebtDetail): DebtDetailResponse {
    const { breakdown } = detail;
    return {
      id: detail.id,
      circleId: detail.circleId,
      member: detail.member,
      period: detail.period,
      expelledOn: detail.expelledOn,
      settledAt: detail.settledAt?.toISOString() ?? null,
      total: MoneyResponse.from(detail.total),
      breakdown: breakdown && {
        overdue: breakdown.overdue.map((item) => DebtInstallmentResponse.from(item)),
        upcoming: breakdown.upcoming.map((item) => DebtInstallmentResponse.from(item)),
        overdueSubtotal: MoneyResponse.from(breakdown.overdueSubtotal),
        upcomingSubtotal: MoneyResponse.from(breakdown.upcomingSubtotal),
        principal: MoneyResponse.from(breakdown.principal),
        lateFee: MoneyResponse.from(breakdown.lateFee),
        retention: MoneyResponse.from(breakdown.retention),
        total: MoneyResponse.from(breakdown.total),
      },
    };
  }
}

/** Mora para el personal (COPAYNI-94): gracia, expulsiones, deudas y devoluciones. Solo lectura. */
@ApiTags('admin')
@ApiBearerAuth()
@Public()
@UseGuards(StaffGuard)
@Controller({ path: 'admin/v1/delinquency', version: VERSION_NEUTRAL })
export class AdminDelinquencyController {
  constructor(
    @Inject(ListDelinquencyUseCase) private readonly list: ListDelinquencyUseCase,
    @Inject(GetDebtDetailUseCase) private readonly debt: GetDebtDetailUseCase,
  ) {}

  @Get()
  @RequireStaff(DELINQUENCY_READERS)
  @ApiOkResponse({ type: DelinquencyResponse, description: 'Envuelto. De lo más reciente' })
  @ApiBadRequestResponse({ description: 'view, limit o cursor inválidos (VALIDATION_ERROR)' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no ve la mora (FORBIDDEN)' })
  async get(@Query() query: DelinquencyQuery): Promise<DelinquencyResponse> {
    const page = await this.list.execute({
      view: query.view,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursor: query.cursor ?? null,
    });
    return {
      items: page.items.map((item) => DelinquencyItemResponse.from(item)),
      nextCursor: page.nextCursor,
      pending: page.pending.map((money) => MoneyResponse.from(money)),
    };
  }

  /**
   * De qué se compone una deuda (COPAYNI-142): lo vencido al expulsar, lo que aún no vencía, el
   * cargo por mora aparte del capital y la retención descontada. El total es el que ya mostraba
   * la lista y no cambia.
   */
  @Get('debts/:expulsionId')
  @RequireStaff(DELINQUENCY_READERS)
  @ApiOkResponse({ type: DebtDetailResponse, description: 'Los subtotales suman el total' })
  @ApiBadRequestResponse({ description: 'expulsionId no es un UUID (VALIDATION_ERROR)' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no ve la mora (FORBIDDEN)' })
  @ApiNotFoundResponse({ description: 'DEBT_NOT_FOUND' })
  async detail(
    @Param(
      'expulsionId',
      new ParseUUIDPipe({
        exceptionFactory: () =>
          new ValidationError('El expulsionId debe ser un UUID', { expulsionId: 'invalid' }),
      }),
    )
    expulsionId: string,
  ): Promise<DebtDetailResponse> {
    return DebtDetailResponse.from(await this.debt.execute(expulsionId));
  }
}
