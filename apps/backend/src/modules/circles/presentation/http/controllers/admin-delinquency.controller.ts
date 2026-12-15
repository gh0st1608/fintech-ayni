import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import { type AppRequest } from '../../../../../shared/presentation/http/app-request';
import { StaffAudited } from '../../../../../shared/presentation/interceptors/staff-audit.interceptor';
import {
  DELINQUENCY_VIEWS,
  type DebtDetail,
  type ReversalBlocker,
  type DelinquencyItem,
  type DelinquencyView,
  GetDebtDetailUseCase,
  ListDelinquencyUseCase,
} from '../../../application/use-cases/admin-delinquency.use-cases';
import {
  DecideDebtWriteOffUseCase,
  ListDebtWriteOffProposalsUseCase,
  ProposeDebtWriteOffUseCase,
} from '../../../application/use-cases/debt-writeoffs.use-cases';
import {
  DecideLateFeeWaiverUseCase,
  ListLateFeeWaiverProposalsUseCase,
  ProposeLateFeeWaiverUseCase,
} from '../../../application/use-cases/late-fee-waivers.use-cases';
import {
  DecideRefundReleaseUseCase,
  ListRefundReleaseProposalsUseCase,
  ProposeRefundReleaseUseCase,
} from '../../../application/use-cases/refund-releases.use-cases';
import {
  DecideExpulsionReversalUseCase,
  ListExpulsionReversalProposalsUseCase,
  ProposeExpulsionReversalUseCase,
} from '../../../application/use-cases/expulsion-reversals.use-cases';
import { type DebtInstallment } from '../../../domain/services/debt-breakdown';
import { type StaffActor } from '../../../domain/staff-approval';
import {
  DebtWriteOffProposalResponse,
  DebtWriteOffProposalsQuery,
  DebtWriteOffProposalsResponse,
  DebtWriteOffResponse,
  ProposeDebtWriteOffRequest,
  RejectDebtWriteOffRequest,
} from '../dto/debt-writeoffs.dto';
import { MoneyResponse } from '../dto/join-config.response';
import {
  LateFeeWaiverProposalResponse,
  LateFeeWaiverProposalsQuery,
  LateFeeWaiverProposalsResponse,
  LateFeeWaiverResponse,
  ProposeLateFeeWaiverRequest,
  RejectLateFeeWaiverRequest,
} from '../dto/late-fee-waivers.dto';
import {
  ProposeRefundReleaseRequest,
  RefundReleaseProposalResponse,
  RefundReleaseProposalsQuery,
  RefundReleaseProposalsResponse,
  RefundReleaseResponse,
  RejectRefundReleaseRequest,
} from '../dto/refund-releases.dto';
import {
  ExpulsionReversalProposalResponse,
  ExpulsionReversalProposalsQuery,
  ExpulsionReversalProposalsResponse,
  ProposeExpulsionReversalRequest,
  RejectExpulsionReversalRequest,
  ExpulsionReversalResponse,
} from '../dto/expulsion-reversals.dto';

/** Quién sigue la mora: finanzas cobra y operaciones atiende (docs/backoffice-plan.md §5). */
const DELINQUENCY_READERS: readonly StaffRole[] = ['finance', 'operations', 'super_admin'];
/**
 * Quién condona el cargo por mora (COPAYNI-143). Operaciones **no** está: atiende el caso y ve la
 * mora, pero quien excepciona una regla de dinero es finanzas. Los mismos roles proponen y
 * deciden, nunca la misma persona, como en el fondo (BO6 sigue sin cerrarse).
 */
const WAIVER_OPERATORS: readonly StaffRole[] = ['finance', 'super_admin'];
/** Quién quita deuda (COPAYNI-144). Los mismos que condonan: es la misma clase de excepción. */
const WRITE_OFF_OPERATORS: readonly StaffRole[] = WAIVER_OPERATORS;

/**
 * Liberar una devolución retenida mueve dinero hacia fuera, así que lo manejan los mismos roles
 * que las demás excepciones de mora: finanzas y el admin general. Operaciones ve la mora y no
 * decide sobre el dinero.
 */
const RELEASE_OPERATORS: readonly StaffRole[] = WAIVER_OPERATORS;
/**
 * Quién revierte una expulsión (COPAYNI-146). Aquí **sí** está operaciones, y es el único caso:
 * la historia es suya porque quien atiende el reclamo de una expulsión indebida es operaciones, y
 * lo que se deshace no es una regla de dinero sino un error de cobro. La retención que vuelve del
 * fondo es consecuencia de deshacerlo, no el objeto de la decisión.
 */
const REVERSAL_OPERATORS: readonly StaffRole[] = DELINQUENCY_READERS;
const DEFAULT_PAGE_SIZE = 25;

/** El id de la expulsión siempre es un uuid; el error es de validación, no un 400 genérico. */
const expulsionIdPipe = (): ParseUUIDPipe =>
  new ParseUUIDPipe({
    exceptionFactory: () =>
      new ValidationError('El expulsionId debe ser un UUID', { expulsionId: 'invalid' }),
  });

const actorOf = (request: AppRequest): StaffActor => ({
  staffId: request.staff!.staffId,
  email: request.staff!.email ?? null,
});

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

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'Cargo condonado (COPAYNI-143); ya descontado de pending, no de lateFee',
  })
  waived!: MoneyResponse | null;

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'Quitado de la deuda (COPAYNI-144); ya descontado de pending',
  })
  writtenOff!: MoneyResponse | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Cerrada por quita, que no es saldada',
  })
  writtenOffAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Devolución retenida por deuda viva (opción X); distinta de aún no vencida',
  })
  refundFrozenAt!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'La expulsión se revirtió (COPAYNI-146): la fila sigue a la vista por trazabilidad, pero no' +
      ' suma en pending y no hay nada que cobrar ni que devolver',
  })
  revertedAt!: string | null;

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
      waived: item.waived ? MoneyResponse.from(item.waived) : null,
      writtenOff: item.writtenOff ? MoneyResponse.from(item.writtenOff) : null,
      writtenOffAt: item.writtenOffAt?.toISOString() ?? null,
      refundFrozenAt: item.refundFrozenAt?.toISOString() ?? null,
      revertedAt: item.revertedAt?.toISOString() ?? null,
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

  @ApiProperty({
    type: [MoneyResponse],
    description: 'Pendiente por moneda: monto más cargo, menos lo condonado y lo quitado',
  })
  pending!: MoneyResponse[];

  @ApiProperty({
    type: [MoneyResponse],
    description: 'Total propio de quitas por moneda (COPAYNI-144); vacío si no hubo',
  })
  writtenOff!: MoneyResponse[];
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

/** Si la expulsión se puede revertir hoy, y si no, cuál de los límites lo impide. */
class ReversibilityResponse {
  @ApiProperty()
  can!: boolean;

  @ApiProperty({
    nullable: true,
    enum: [
      'already_reverted',
      'turn_taken',
      'circle_finished',
      'debt_settled',
      'debt_written_off',
      'no_defaulted_installment',
    ],
    description: 'Nulo si se puede revertir',
  })
  blockedBy!: ReversalBlocker | null;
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
    type: MoneyResponse,
    description: 'El cargo aplicado, que es el techo de una condonación',
  })
  lateFee!: MoneyResponse;

  @ApiProperty({
    type: DebtBreakdownResponse,
    nullable: true,
    description: 'null si no se pudo recomponer de forma que sume el total',
  })
  breakdown!: DebtBreakdownResponse | null;

  @ApiProperty({ type: MoneyResponse, description: 'Cargo condonado; cero si no hubo' })
  waived!: MoneyResponse;

  @ApiProperty({ type: MoneyResponse, description: 'Quitado de la deuda; cero si no hubo' })
  writtenOff!: MoneyResponse;

  @ApiProperty({
    type: MoneyResponse,
    description: 'total - waived - writtenOff: lo que queda por cobrar',
  })
  outstanding!: MoneyResponse;

  @ApiProperty({ type: [LateFeeWaiverResponse], description: 'De la más reciente' })
  waivers!: LateFeeWaiverResponse[];

  @ApiProperty({ type: [DebtWriteOffResponse], description: 'De la más reciente' })
  writeOffs!: DebtWriteOffResponse[];

  @ApiProperty({ description: 'La deuda quedó cerrada por quita: no se cobra ni bloquea' })
  closedByWriteOff!: boolean;

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'Lo aportado; null si ya había cobrado el pozo y no tiene devolución',
  })
  paid!: MoneyResponse | null;

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'Su devolución, ya neta de la penalidad; null si ya había cobrado',
  })
  refund!: MoneyResponse | null;

  @ApiProperty({
    type: MoneyResponse,
    nullable: true,
    description: 'Retenida por esta deuda y sin pagar; cobrarla la libera sola (opción X)',
  })
  frozenRefund!: MoneyResponse | null;

  @ApiProperty({
    type: [RefundReleaseResponse],
    description: 'Liberaciones a mano de esa devolución (COPAYNI-145); como mucho una',
  })
  refundReleases!: RefundReleaseResponse[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Cuándo se revirtió la expulsión (COPAYNI-146); nulo si sigue en pie',
  })
  revertedAt!: string | null;

  @ApiProperty({
    type: ReversibilityResponse,
    description: 'Si hoy se puede revertir, y si no, cuál de los límites lo impide',
  })
  reversible!: ReversibilityResponse;

  @ApiProperty({
    type: [ExpulsionReversalResponse],
    description: 'Reversiones de esa expulsión (COPAYNI-146); como mucho una',
  })
  expulsionReversals!: ExpulsionReversalResponse[];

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
      lateFee: MoneyResponse.from(detail.lateFee),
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
      waived: MoneyResponse.from(detail.waived),
      writtenOff: MoneyResponse.from(detail.writtenOff),
      outstanding: MoneyResponse.from(detail.outstanding),
      waivers: detail.waivers.map((waiver) => LateFeeWaiverResponse.from(waiver)),
      writeOffs: detail.writeOffs.map((writeOff) => DebtWriteOffResponse.from(writeOff)),
      closedByWriteOff: detail.closedByWriteOff,
      paid: detail.refundPosition ? MoneyResponse.from(detail.refundPosition.paid) : null,
      refund: detail.refundPosition ? MoneyResponse.from(detail.refundPosition.refund) : null,
      frozenRefund: detail.frozenRefund ? MoneyResponse.from(detail.frozenRefund) : null,
      refundReleases: detail.refundReleases.map((release) => RefundReleaseResponse.from(release)),
      revertedAt: detail.revertedAt?.toISOString() ?? null,
      reversible: detail.reversible,
      expulsionReversals: detail.expulsionReversals.map((reversal) =>
        ExpulsionReversalResponse.from(reversal),
      ),
    };
  }
}

/**
 * Mora para el personal (COPAYNI-94): gracia, expulsiones, deudas y devoluciones.
 *
 * Lo único que escribe son las dos excepciones —condonar el cargo (COPAYNI-143) y quitar la deuda
 * (COPAYNI-144)—, y ni siquiera esas cambian nada por sí solas: dejan una propuesta que otra
 * persona tiene que aprobar.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Public()
@UseGuards(StaffGuard)
@Controller({ path: 'admin/v1/delinquency', version: VERSION_NEUTRAL })
export class AdminDelinquencyController {
  constructor(
    @Inject(ListDelinquencyUseCase) private readonly list: ListDelinquencyUseCase,
    @Inject(GetDebtDetailUseCase) private readonly debt: GetDebtDetailUseCase,
    @Inject(ProposeLateFeeWaiverUseCase) private readonly propose: ProposeLateFeeWaiverUseCase,
    @Inject(ListLateFeeWaiverProposalsUseCase)
    private readonly proposals: ListLateFeeWaiverProposalsUseCase,
    @Inject(DecideLateFeeWaiverUseCase) private readonly decide: DecideLateFeeWaiverUseCase,
    @Inject(ProposeDebtWriteOffUseCase)
    private readonly proposeWriteOffUseCase: ProposeDebtWriteOffUseCase,
    @Inject(ListDebtWriteOffProposalsUseCase)
    private readonly writeOffProposals: ListDebtWriteOffProposalsUseCase,
    @Inject(DecideDebtWriteOffUseCase) private readonly decideWriteOff: DecideDebtWriteOffUseCase,
    @Inject(ProposeRefundReleaseUseCase)
    private readonly proposeReleaseUseCase: ProposeRefundReleaseUseCase,
    @Inject(ListRefundReleaseProposalsUseCase)
    private readonly releaseProposals: ListRefundReleaseProposalsUseCase,
    @Inject(DecideRefundReleaseUseCase)
    private readonly decideRelease: DecideRefundReleaseUseCase,
    @Inject(ProposeExpulsionReversalUseCase)
    private readonly proposeReversalUseCase: ProposeExpulsionReversalUseCase,
    @Inject(ListExpulsionReversalProposalsUseCase)
    private readonly reversalProposals: ListExpulsionReversalProposalsUseCase,
    @Inject(DecideExpulsionReversalUseCase)
    private readonly decideReversal: DecideExpulsionReversalUseCase,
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
      writtenOff: page.writtenOff.map((money) => MoneyResponse.from(money)),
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
    @Param('expulsionId', expulsionIdPipe()) expulsionId: string,
  ): Promise<DebtDetailResponse> {
    return DebtDetailResponse.from(await this.debt.execute(expulsionId));
  }

  /**
   * Propone condonar el cargo por mora, entero o en parte (COPAYNI-143). **No cambia la deuda:**
   * queda pendiente hasta que otra persona la apruebe con step-up.
   */
  @Post('debts/:expulsionId/late-fee-waivers')
  @RequireStaff(WAIVER_OPERATORS)
  @StaffAudited('delinquency.late_fee_waiver.propose', {
    entity: 'circle_expulsion',
    idParam: 'expulsionId',
    bodyFields: ['amount', 'reasonCode', 'note'],
  })
  @ApiCreatedResponse({
    type: LateFeeWaiverProposalResponse,
    description: 'Envuelto. Queda pendiente: la deuda no cambia todavía',
  })
  @ApiBadRequestResponse({
    description: 'amount o reasonCode inválidos, o amount mayor que el cargo (exceeds_late_fee)',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no condona cargos (FORBIDDEN)' })
  @ApiNotFoundResponse({ description: 'DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description: 'DEBT_ALREADY_SETTLED o WAIVER_PROPOSAL_PENDING: ya hay una esperando decisión',
  })
  async proposeWaiver(
    @Param('expulsionId', expulsionIdPipe()) expulsionId: string,
    @Body() body: ProposeLateFeeWaiverRequest,
    @Req() request: AppRequest,
  ): Promise<LateFeeWaiverProposalResponse> {
    return LateFeeWaiverProposalResponse.from(
      await this.propose.execute({
        expulsionId,
        amount: body.amount,
        reasonCode: body.reasonCode,
        note: body.note,
        staff: actorOf(request),
      }),
    );
  }

  /** Las propuestas de condonación, de la más reciente. Comparten riel, no bandeja. */
  @Get('late-fee-waivers')
  @RequireStaff(DELINQUENCY_READERS)
  @ApiOkResponse({
    type: LateFeeWaiverProposalsResponse,
    description: 'Envuelto. De la más reciente',
  })
  @ApiBadRequestResponse({ description: 'status, limit o cursor inválidos' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no ve la mora (FORBIDDEN)' })
  async listWaivers(
    @Query() query: LateFeeWaiverProposalsQuery,
  ): Promise<LateFeeWaiverProposalsResponse> {
    const page = await this.proposals.execute({
      status: query.status,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursor: query.cursor ?? null,
    });
    return {
      items: page.items.map((approval) => LateFeeWaiverProposalResponse.from(approval)),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * Aprueba la condonación: aquí es donde la deuda baja. Exige step-up por ser acción crítica, y
   * nunca puede aprobarla quien la propuso.
   */
  @Post('late-fee-waivers/:approvalId/approve')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(WAIVER_OPERATORS, { stepUp: true })
  @StaffAudited('delinquency.late_fee_waiver.approve', {
    entity: 'staff_approval',
    idParam: 'approvalId',
  })
  @ApiOkResponse({
    type: LateFeeWaiverProposalResponse,
    description: 'Envuelto. La condonación queda registrada y la deuda baja en ese importe',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o sin autenticación reciente' })
  @ApiForbiddenResponse({
    description:
      'El rol no condona cargos (FORBIDDEN) o es tu propia propuesta' + ' (APPROVAL_SELF_DECISION)',
  })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND o DEBT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'APPROVAL_NOT_PENDING o DEBT_ALREADY_SETTLED' })
  async approveWaiver(
    @Param('approvalId') approvalId: string,
    @Req() request: AppRequest,
  ): Promise<LateFeeWaiverProposalResponse> {
    return LateFeeWaiverProposalResponse.from(
      await this.decide.execute({
        id: approvalId,
        decision: 'approved',
        reason: null,
        staff: actorOf(request),
      }),
    );
  }

  /** Rechaza la condonación: el cargo se queda como está y la propuesta se cierra con su motivo. */
  @Post('late-fee-waivers/:approvalId/reject')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(WAIVER_OPERATORS)
  @StaffAudited('delinquency.late_fee_waiver.reject', {
    entity: 'staff_approval',
    idParam: 'approvalId',
    bodyFields: ['reason'],
  })
  @ApiOkResponse({ type: LateFeeWaiverProposalResponse, description: 'Envuelto. No se condona' })
  @ApiBadRequestResponse({ description: 'Falta el motivo (VALIDATION_ERROR)' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN o APPROVAL_SELF_DECISION' })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND' })
  @ApiConflictResponse({ description: 'APPROVAL_NOT_PENDING' })
  async rejectWaiver(
    @Param('approvalId') approvalId: string,
    @Body() body: RejectLateFeeWaiverRequest,
    @Req() request: AppRequest,
  ): Promise<LateFeeWaiverProposalResponse> {
    return LateFeeWaiverProposalResponse.from(
      await this.decide.execute({
        id: approvalId,
        decision: 'rejected',
        reason: body.reason,
        staff: actorOf(request),
      }),
    );
  }

  /**
   * Propone quitar la deuda, entera o en parte (COPAYNI-144). **No cambia el saldo:** queda
   * pendiente hasta que otra persona la apruebe con step-up.
   *
   * Dos techos, y los dos se explican en el error: el saldo pendiente (`exceeds_outstanding`) y lo
   * que el piso del 5 % de penalidad permite recuperar (`breaches_penalty_floor`).
   */
  @Post('debts/:expulsionId/write-offs')
  @RequireStaff(WRITE_OFF_OPERATORS)
  @StaffAudited('delinquency.debt_writeoff.propose', {
    entity: 'circle_expulsion',
    idParam: 'expulsionId',
    bodyFields: ['amount', 'reasonCode', 'note'],
  })
  @ApiCreatedResponse({
    type: DebtWriteOffProposalResponse,
    description: 'Envuelto. Queda pendiente: el saldo no cambia todavía',
  })
  @ApiBadRequestResponse({
    description:
      'amount o reasonCode inválidos, amount mayor que el saldo (exceeds_outstanding) o que lo' +
      ' que el piso permite (breaches_penalty_floor)',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no quita deuda (FORBIDDEN)' })
  @ApiNotFoundResponse({ description: 'DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'DEBT_ALREADY_SETTLED, DEBT_ALREADY_WRITTEN_OFF o WRITEOFF_PROPOSAL_PENDING: ya hay una' +
      ' esperando decisión',
  })
  async proposeWriteOff(
    @Param('expulsionId', expulsionIdPipe()) expulsionId: string,
    @Body() body: ProposeDebtWriteOffRequest,
    @Req() request: AppRequest,
  ): Promise<DebtWriteOffProposalResponse> {
    return DebtWriteOffProposalResponse.from(
      await this.proposeWriteOffUseCase.execute({
        expulsionId,
        amount: body.amount,
        reasonCode: body.reasonCode,
        note: body.note,
        staff: actorOf(request),
      }),
    );
  }

  /** Las propuestas de quita, de la más reciente. Comparten riel con las condonaciones, no lista. */
  @Get('write-offs')
  @RequireStaff(DELINQUENCY_READERS)
  @ApiOkResponse({
    type: DebtWriteOffProposalsResponse,
    description: 'Envuelto. De la más reciente',
  })
  @ApiBadRequestResponse({ description: 'status, limit o cursor inválidos' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no ve la mora (FORBIDDEN)' })
  async listWriteOffs(
    @Query() query: DebtWriteOffProposalsQuery,
  ): Promise<DebtWriteOffProposalsResponse> {
    const page = await this.writeOffProposals.execute({
      status: query.status,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursor: query.cursor ?? null,
    });
    return {
      items: page.items.map((approval) => DebtWriteOffProposalResponse.from(approval)),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * Aprueba la quita: aquí es donde el saldo baja y, si llega a cero, la deuda queda cerrada por
   * quita. Exige step-up y nunca puede aprobarla quien la propuso.
   */
  @Post('write-offs/:approvalId/approve')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(WRITE_OFF_OPERATORS, { stepUp: true })
  @StaffAudited('delinquency.debt_writeoff.approve', {
    entity: 'staff_approval',
    idParam: 'approvalId',
  })
  @ApiOkResponse({
    type: DebtWriteOffProposalResponse,
    description: 'Envuelto. La quita queda registrada y el saldo baja en ese importe',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o sin autenticación reciente' })
  @ApiForbiddenResponse({
    description:
      'El rol no quita deuda (FORBIDDEN) o es tu propia propuesta (APPROVAL_SELF_DECISION)',
  })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND o DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description: 'APPROVAL_NOT_PENDING, DEBT_ALREADY_SETTLED o DEBT_ALREADY_WRITTEN_OFF',
  })
  async approveWriteOff(
    @Param('approvalId') approvalId: string,
    @Req() request: AppRequest,
  ): Promise<DebtWriteOffProposalResponse> {
    return DebtWriteOffProposalResponse.from(
      await this.decideWriteOff.execute({
        id: approvalId,
        decision: 'approved',
        reason: null,
        staff: actorOf(request),
      }),
    );
  }

  /** Rechaza la quita: la deuda se queda viva y la propuesta se cierra con su motivo. */
  @Post('write-offs/:approvalId/reject')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(WRITE_OFF_OPERATORS)
  @StaffAudited('delinquency.debt_writeoff.reject', {
    entity: 'staff_approval',
    idParam: 'approvalId',
    bodyFields: ['reason'],
  })
  @ApiOkResponse({ type: DebtWriteOffProposalResponse, description: 'Envuelto. No se quita nada' })
  @ApiBadRequestResponse({ description: 'Falta el motivo (VALIDATION_ERROR)' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN o APPROVAL_SELF_DECISION' })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND' })
  @ApiConflictResponse({ description: 'APPROVAL_NOT_PENDING' })
  async rejectWriteOff(
    @Param('approvalId') approvalId: string,
    @Body() body: RejectDebtWriteOffRequest,
    @Req() request: AppRequest,
  ): Promise<DebtWriteOffProposalResponse> {
    return DebtWriteOffProposalResponse.from(
      await this.decideWriteOff.execute({
        id: approvalId,
        decision: 'rejected',
        reason: body.reason,
        staff: actorOf(request),
      }),
    );
  }
  /**
   * Propone liberar la devolución retenida (COPAYNI-145). **No paga nada:** queda pendiente hasta
   * que otra persona la apruebe con step-up.
   *
   * Sin importe en el cuerpo: la devolución se paga entera y su cifra está fijada desde que cerró
   * la junta, ya neta de la penalidad del 5 %.
   */
  @Post('debts/:expulsionId/refund-release')
  @RequireStaff(RELEASE_OPERATORS)
  @StaffAudited('delinquency.refund_release.propose', {
    entity: 'circle_expulsion',
    idParam: 'expulsionId',
    bodyFields: ['reasonCode', 'note'],
  })
  @ApiCreatedResponse({
    type: RefundReleaseProposalResponse,
    description: 'Envuelto. Queda pendiente: no se transfiere nada todavía',
  })
  @ApiBadRequestResponse({ description: 'reasonCode inválido o nota demasiado larga' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no libera devoluciones (FORBIDDEN)' })
  @ApiNotFoundResponse({ description: 'DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'CIRCLE_NOT_FINISHED, NO_REFUND_TO_RELEASE, REFUND_NOT_FROZEN, REFUND_ALREADY_PAID o' +
      ' RELEASE_PROPOSAL_PENDING',
  })
  async proposeRefundRelease(
    @Param('expulsionId') expulsionId: string,
    @Body() body: ProposeRefundReleaseRequest,
    @Req() request: AppRequest,
  ): Promise<RefundReleaseProposalResponse> {
    return RefundReleaseProposalResponse.from(
      await this.proposeReleaseUseCase.execute({
        expulsionId,
        reasonCode: body.reasonCode,
        note: body.note,
        staff: actorOf(request),
      }),
    );
  }

  /** Las propuestas de liberación, de la más reciente. */
  @Get('refund-releases')
  @RequireStaff(DELINQUENCY_READERS)
  @ApiOkResponse({
    type: RefundReleaseProposalsResponse,
    description: 'Envuelto. De la más reciente',
  })
  @ApiBadRequestResponse({ description: 'status, limit o cursor inválidos' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no ve la mora (FORBIDDEN)' })
  async listRefundReleases(
    @Query() query: RefundReleaseProposalsQuery,
  ): Promise<RefundReleaseProposalsResponse> {
    const page = await this.releaseProposals.execute({
      status: query.status,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursor: query.cursor ?? null,
    });
    return {
      items: page.items.map((approval) => RefundReleaseProposalResponse.from(approval)),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * Aprueba la liberación: **aquí sale el dinero**. La deuda no se toca y sigue visible con su
   * saldo. Exige step-up y nunca puede aprobarla quien la propuso.
   */
  @Post('refund-releases/:approvalId/approve')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(RELEASE_OPERATORS, { stepUp: true })
  @StaffAudited('delinquency.refund_release.approve', {
    entity: 'staff_approval',
    idParam: 'approvalId',
  })
  @ApiOkResponse({
    type: RefundReleaseProposalResponse,
    description: 'Envuelto. La devolución queda pagada y la deuda sigue viva',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o sin autenticación reciente' })
  @ApiForbiddenResponse({
    description:
      'El rol no libera devoluciones (FORBIDDEN) o es tu propia propuesta' +
      ' (APPROVAL_SELF_DECISION)',
  })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND o DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'APPROVAL_NOT_PENDING, CIRCLE_NOT_FINISHED, NO_REFUND_TO_RELEASE, REFUND_NOT_FROZEN o' +
      ' REFUND_ALREADY_PAID',
  })
  async approveRefundRelease(
    @Param('approvalId') approvalId: string,
    @Req() request: AppRequest,
  ): Promise<RefundReleaseProposalResponse> {
    return RefundReleaseProposalResponse.from(
      await this.decideRelease.execute({
        id: approvalId,
        decision: 'approved',
        reason: null,
        staff: actorOf(request),
      }),
    );
  }

  /** Rechaza la liberación: la devolución sigue retenida y la propuesta se cierra con su motivo. */
  @Post('refund-releases/:approvalId/reject')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(RELEASE_OPERATORS)
  @StaffAudited('delinquency.refund_release.reject', {
    entity: 'staff_approval',
    idParam: 'approvalId',
    bodyFields: ['reason'],
  })
  @ApiOkResponse({
    type: RefundReleaseProposalResponse,
    description: 'Envuelto. No se transfiere nada',
  })
  @ApiBadRequestResponse({ description: 'Falta el motivo (VALIDATION_ERROR)' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN o APPROVAL_SELF_DECISION' })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND' })
  @ApiConflictResponse({ description: 'APPROVAL_NOT_PENDING' })
  async rejectRefundRelease(
    @Param('approvalId') approvalId: string,
    @Body() body: RejectRefundReleaseRequest,
    @Req() request: AppRequest,
  ): Promise<RefundReleaseProposalResponse> {
    return RefundReleaseProposalResponse.from(
      await this.decideRelease.execute({
        id: approvalId,
        decision: 'rejected',
        reason: body.reason,
        staff: actorOf(request),
      }),
    );
  }

  /**
   * Propone revertir la expulsión (COPAYNI-146). **No deshace nada:** queda pendiente hasta que
   * otra persona la apruebe con step-up.
   *
   * Sin importes ni efectos en el cuerpo: lo que se deshace lo determina la expulsión.
   */
  @Post('expulsions/:expulsionId/reversal')
  @RequireStaff(REVERSAL_OPERATORS)
  @StaffAudited('delinquency.expulsion_reversal.propose', {
    entity: 'circle_expulsion',
    idParam: 'expulsionId',
    bodyFields: ['reasonCode', 'note'],
  })
  @ApiCreatedResponse({
    type: ExpulsionReversalProposalResponse,
    description: 'Envuelto. Queda pendiente: el miembro sigue fuera por ahora',
  })
  @ApiBadRequestResponse({ description: 'reasonCode inválido o nota demasiado larga' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no revierte expulsiones (FORBIDDEN)' })
  @ApiNotFoundResponse({ description: 'DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'TURN_ALREADY_TAKEN, CIRCLE_ALREADY_FINISHED, EXPULSION_ALREADY_REVERTED,' +
      ' DEBT_ALREADY_CLOSED, NO_DEFAULTED_INSTALLMENT o REVERSAL_PROPOSAL_PENDING',
  })
  async proposeExpulsionReversal(
    @Param('expulsionId', expulsionIdPipe()) expulsionId: string,
    @Body() body: ProposeExpulsionReversalRequest,
    @Req() request: AppRequest,
  ): Promise<ExpulsionReversalProposalResponse> {
    return ExpulsionReversalProposalResponse.from(
      await this.proposeReversalUseCase.execute({
        expulsionId,
        reasonCode: body.reasonCode,
        note: body.note,
        staff: actorOf(request),
      }),
    );
  }

  /** Las propuestas de reversión, de la más reciente. */
  @Get('expulsion-reversals')
  @RequireStaff(DELINQUENCY_READERS)
  @ApiOkResponse({
    type: ExpulsionReversalProposalsResponse,
    description: 'Envuelto. De la más reciente',
  })
  @ApiBadRequestResponse({ description: 'status, limit o cursor inválidos' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no ve la mora (FORBIDDEN)' })
  async listExpulsionReversals(
    @Query() query: ExpulsionReversalProposalsQuery,
  ): Promise<ExpulsionReversalProposalsResponse> {
    const page = await this.reversalProposals.execute({
      status: query.status,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursor: query.cursor ?? null,
    });
    return {
      items: page.items.map((approval) => ExpulsionReversalProposalResponse.from(approval)),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * Aprueba la reversión: **aquí se deshace la expulsión**, entera y en una transacción. El
   * miembro vuelve con su turno, su deuda deja de existir y de bloquear, la cuota vuelve a
   * cobrable y, si la había, su retención vuelve del fondo. Exige step-up y la decide otra persona.
   */
  @Post('expulsion-reversals/:approvalId/approve')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(REVERSAL_OPERATORS, { stepUp: true })
  @StaffAudited('delinquency.expulsion_reversal.approve', {
    entity: 'staff_approval',
    idParam: 'approvalId',
  })
  @ApiOkResponse({
    type: ExpulsionReversalProposalResponse,
    description: 'Envuelto. El miembro vuelve a la junta con su turno',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o sin autenticación reciente' })
  @ApiForbiddenResponse({
    description:
      'El rol no revierte expulsiones (FORBIDDEN) o es tu propia propuesta' +
      ' (APPROVAL_SELF_DECISION)',
  })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND o DEBT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'APPROVAL_NOT_PENDING, TURN_ALREADY_TAKEN, CIRCLE_ALREADY_FINISHED,' +
      ' EXPULSION_ALREADY_REVERTED, DEBT_ALREADY_CLOSED o NO_DEFAULTED_INSTALLMENT',
  })
  async approveExpulsionReversal(
    @Param('approvalId') approvalId: string,
    @Req() request: AppRequest,
  ): Promise<ExpulsionReversalProposalResponse> {
    return ExpulsionReversalProposalResponse.from(
      await this.decideReversal.execute({
        id: approvalId,
        decision: 'approved',
        reason: null,
        staff: actorOf(request),
      }),
    );
  }

  /** Rechaza la reversión: el miembro sigue expulsado y la propuesta se cierra con su motivo. */
  @Post('expulsion-reversals/:approvalId/reject')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(REVERSAL_OPERATORS)
  @StaffAudited('delinquency.expulsion_reversal.reject', {
    entity: 'staff_approval',
    idParam: 'approvalId',
    bodyFields: ['reason'],
  })
  @ApiOkResponse({
    type: ExpulsionReversalProposalResponse,
    description: 'Envuelto. No se deshace nada',
  })
  @ApiBadRequestResponse({ description: 'Falta el motivo (VALIDATION_ERROR)' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'FORBIDDEN o APPROVAL_SELF_DECISION' })
  @ApiNotFoundResponse({ description: 'APPROVAL_NOT_FOUND' })
  @ApiConflictResponse({ description: 'APPROVAL_NOT_PENDING' })
  async rejectExpulsionReversal(
    @Param('approvalId') approvalId: string,
    @Body() body: RejectExpulsionReversalRequest,
    @Req() request: AppRequest,
  ): Promise<ExpulsionReversalProposalResponse> {
    return ExpulsionReversalProposalResponse.from(
      await this.decideReversal.execute({
        id: approvalId,
        decision: 'rejected',
        reason: body.reason,
        staff: actorOf(request),
      }),
    );
  }
}
