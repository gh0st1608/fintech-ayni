import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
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

import { type StaffRole } from '../../../shared/application/ports/staff-authenticator.port';
import { Public } from '../../../shared/presentation/decorators/public.decorator';
import { RequireStaff, StaffGuard } from '../../../shared/presentation/guards/staff.guard';
import { type AppRequest } from '../../../shared/presentation/http/app-request';
import { StaffAudited } from '../../../shared/presentation/interceptors/staff-audit.interceptor';
import { type StaffActor } from '../../circles/domain/staff-approval';
import {
  DecideParameterChangeUseCase,
  ListParameterProposalsUseCase,
  ListParameterVersionsUseCase,
  ProposeParameterChangeUseCase,
} from '../application/parameter-changes.use-cases';
import { PARAMETER_PROPOSERS } from '../domain/catalog';
import {
  ParameterHistoryQuery,
  ParameterProposalResponse,
  ParameterProposalsQuery,
  ParameterProposalsResponse,
  ParameterVersionHistoryResponse,
  PreviewParameterChangeRequest,
  PreviewParameterChangeResponse,
  ProposeParameterChangeRequest,
  ProposeParameterChangeResponse,
  RejectParameterChangeRequest,
  toImpactResponse,
} from './parameter-changes.dto';
import {
  ListBusinessParametersUseCase,
  PARAMETER_SOURCES,
  type ParameterSource,
} from '../application/list-parameters.use-case';
import {
  PARAMETER_DOMAINS,
  PARAMETER_TYPES,
  type ParameterDomain,
  RETROACTIVITY_GROUPS,
  type ParameterType,
  type RetroactivityGroup,
} from '../domain/catalog';

/**
 * Quién consulta los parámetros de negocio.
 *
 * La épica reparte así los papeles: riesgo y finanzas proponen, `super_admin` aprueba los de
 * riesgo y operaciones consulta. No hay rol de riesgo en el proveedor de identidad, así que lo
 * cubre `finance`. `support` no entra: no necesita las reglas para atender a una persona, y abrir
 * la lectura a todo el personal ampliaría sin motivo quién ve la configuración del producto.
 *
 * Quién **propone y aprueba** se decide en COPAYNI-137 y COPAYNI-141, con su step-up. Esto es solo
 * lectura.
 */
const PARAMETER_READERS: readonly StaffRole[] = ['operations', 'finance', 'super_admin'];

/**
 * Quién propone, y el conjunto **más amplio** que puede decidir. Es la reja gruesa: quién decide
 * de verdad depende del grupo del parámetro, y eso lo comprueba el caso de uso porque un guardia
 * estático no conoce el parámetro (COPAYNI-141).
 */
const PROPOSERS = PARAMETER_PROPOSERS as unknown as readonly StaffRole[];
const DEFAULT_PAGE_SIZE = 25;

const actorOf = (request: AppRequest): StaffActor => ({
  staffId: request.staff!.staffId,
  email: request.staff!.email ?? null,
});

class ParameterVersionResponse {
  @ApiProperty({ example: '2026-12-10', description: 'Desde cuándo rige (America/Lima)' })
  effectiveFrom!: string;

  @ApiProperty()
  proposedBy!: string;

  @ApiProperty()
  approvedBy!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  publishedAt!: string;
}

class ParameterResponse {
  @ApiProperty({
    example: 'LATE_FEE_BPS',
    description: 'La misma clave que la variable de entorno',
  })
  key!: string;

  @ApiProperty({
    enum: RETROACTIVITY_GROUPS,
    description:
      'Qué alcanza un cambio: frozen_on_accept solo a quien acepte después, read_at_runtime lo' +
      ' relee el motor, entry_gate solo gobierna uniones y juntas nuevas',
  })
  group!: RetroactivityGroup;

  @ApiProperty({ enum: PARAMETER_TYPES })
  type!: ParameterType;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'bps' })
  unit!: string | null;

  @ApiProperty({
    enum: PARAMETER_DOMAINS,
    description:
      'De qué trata, que es un eje distinto de la retroactividad y decide el permiso' +
      ' (COPAYNI-141). operational son plazos y la zona de negocio: ni oferta, ni riesgo,' +
      ' ni identidad',
  })
  domain!: ParameterDomain;

  @ApiProperty({
    description: 'Si **quien pregunta** puede proponer un cambio: depende de sus roles',
  })
  editable!: boolean;

  @ApiProperty({ description: 'Si el parámetro se puede cambiar en caliente, para cualquiera' })
  configurable!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Por qué está en ese grupo, o por qué no es editable',
  })
  note!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Texto canónico vigente; null si nadie lo configuró',
  })
  value!: string | null;

  @ApiProperty({
    enum: PARAMETER_SOURCES,
    description: 'unset: está en el catálogo y nadie lo configuró',
  })
  source!: ParameterSource;

  @ApiPropertyOptional({ nullable: true, type: ParameterVersionResponse })
  version!: ParameterVersionResponse | null;
}

class ParametersResponse {
  @ApiProperty({ type: [ParameterResponse], description: 'El catálogo completo, por grupo' })
  items!: ParameterResponse[];

  @ApiProperty({ example: '2026-12-03', description: 'Fecha de negocio de la resolución' })
  asOf!: string;
}

/**
 * Parámetros de negocio versionados (COPAYNI-134, fase 4 de `docs/backoffice-plan.md`).
 *
 * Solo lectura. Mientras un parámetro no tenga ninguna versión publicada, su valor es el del
 * entorno y así se informa: la pantalla tiene que poder distinguir «esto lo decidió alguien aquí»
 * de «esto viene del despliegue», porque son dos cosas distintas para quien audita.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Public()
@UseGuards(StaffGuard)
@Controller({ path: 'admin/v1/parameters', version: VERSION_NEUTRAL })
export class AdminParametersController {
  constructor(
    @Inject(ListBusinessParametersUseCase)
    private readonly parameters: ListBusinessParametersUseCase,
    @Inject(ListParameterVersionsUseCase)
    private readonly versions: ListParameterVersionsUseCase,
    @Inject(ProposeParameterChangeUseCase)
    private readonly propose: ProposeParameterChangeUseCase,
  ) {}

  @Get()
  @RequireStaff(PARAMETER_READERS)
  @ApiOkResponse({ type: ParametersResponse, description: 'Envuelto. El catálogo completo' })
  @ApiUnauthorizedResponse({ description: 'Sin token del personal o token inválido' })
  @ApiForbiddenResponse({ description: 'El rol no consulta los parámetros (FORBIDDEN)' })
  list(@Req() request: AppRequest): Promise<ParametersResponse> {
    // Los roles entran porque `editable` es por persona desde COPAYNI-141.
    return this.parameters.execute(request.staff!.roles);
  }

  @Get(':parameterKey/versions')
  @RequireStaff(PARAMETER_READERS)
  @ApiOkResponse({
    type: ParameterVersionHistoryResponse,
    description: 'Envuelto. De la decisión más reciente, publicadas y rechazadas',
  })
  @ApiBadRequestResponse({ description: 'asOf no es una fecha YYYY-MM-DD' })
  @ApiNotFoundResponse({ description: 'No es un parámetro de negocio' })
  async history(
    @Param('parameterKey') parameterKey: string,
    @Query() query: ParameterHistoryQuery,
  ): Promise<ParameterVersionHistoryResponse> {
    const items = await this.versions.execute(parameterKey, query.asOf);
    return { items: items.map((entry) => ({ ...entry, at: entry.at.toISOString() })) };
  }

  @Post(':parameterKey/preview')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(PROPOSERS)
  @ApiOkResponse({
    type: PreviewParameterChangeResponse,
    description: 'Envuelto. No registra nada: informa el impacto y los invariantes incumplidos',
  })
  @ApiNotFoundResponse({ description: 'No es un parámetro de negocio' })
  async preview(
    @Param('parameterKey') parameterKey: string,
    @Body() body: PreviewParameterChangeRequest,
  ): Promise<PreviewParameterChangeResponse> {
    const { impact, violations } = await this.propose.preview(parameterKey, body.value);
    return {
      impact: toImpactResponse(impact),
      violations: violations.map(({ invariant, keys }) => ({ invariant, keys: [...keys] })),
    };
  }

  @Post(':parameterKey/proposals')
  @RequireStaff(PROPOSERS)
  @StaffAudited('business_parameter.propose', {
    entity: 'business_parameter',
    idParam: 'parameterKey',
    bodyFields: ['value', 'effectiveFrom', 'reason'],
  })
  @ApiCreatedResponse({
    type: ProposeParameterChangeResponse,
    description: 'Envuelto. Queda pendiente: no cambia ningún valor vigente',
  })
  @ApiBadRequestResponse({ description: 'Invariante incumplido, vigencia no futura o sin motivo' })
  @ApiConflictResponse({ description: 'Ese parámetro ya tiene una propuesta pendiente' })
  @ApiNotFoundResponse({ description: 'No es un parámetro de negocio' })
  async proposeChange(
    @Param('parameterKey') parameterKey: string,
    @Body() body: ProposeParameterChangeRequest,
    @Req() request: AppRequest,
  ): Promise<ProposeParameterChangeResponse> {
    const { approval, impact } = await this.propose.execute({
      parameterKey,
      value: body.value,
      effectiveFrom: body.effectiveFrom,
      reason: body.reason,
      staff: actorOf(request),
      roles: request.staff!.roles,
    });
    return {
      proposal: ParameterProposalResponse.from(approval),
      impact: toImpactResponse(impact),
    };
  }
}

/**
 * Propuestas de cambio y su decisión (COPAYNI-136 y 137). Va en su propio controlador porque sus
 * rutas no cuelgan de una clave de parámetro y colisionarían con `:parameterKey`.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Public()
@UseGuards(StaffGuard)
@Controller({ path: 'admin/v1/parameter-proposals', version: VERSION_NEUTRAL })
export class AdminParameterProposalsController {
  constructor(
    @Inject(ListParameterProposalsUseCase)
    private readonly proposals: ListParameterProposalsUseCase,
    @Inject(DecideParameterChangeUseCase)
    private readonly decide: DecideParameterChangeUseCase,
  ) {}

  @Get()
  @RequireStaff(PARAMETER_READERS)
  @ApiOkResponse({ type: ParameterProposalsResponse, description: 'Envuelto. De la más reciente' })
  async list(@Query() query: ParameterProposalsQuery): Promise<ParameterProposalsResponse> {
    const page = await this.proposals.execute({
      status: query.status,
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      cursor: query.cursor ?? null,
    });
    return {
      items: page.items.map((approval) => ParameterProposalResponse.from(approval)),
      nextCursor: page.nextCursor,
    };
  }

  @Post(':proposalId/approve')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(PROPOSERS, { stepUp: true })
  @StaffAudited('business_parameter.approve', {
    entity: 'staff_approval',
    idParam: 'proposalId',
  })
  @ApiOkResponse({
    type: ParameterProposalResponse,
    description: 'Envuelto. La versión queda publicada y rige desde su vigencia',
  })
  @ApiConflictResponse({ description: 'Ya no estaba pendiente, venció, o la propuso esta persona' })
  @ApiForbiddenResponse({ description: 'El rol no decide ese grupo de parámetros (FORBIDDEN)' })
  async approve(
    @Param('proposalId') proposalId: string,
    @Req() request: AppRequest,
  ): Promise<ParameterProposalResponse> {
    return ParameterProposalResponse.from(
      await this.decide.execute({
        id: proposalId,
        decision: 'approved',
        reason: null,
        staff: actorOf(request),
        roles: request.staff!.roles,
      }),
    );
  }

  @Post(':proposalId/reject')
  @HttpCode(HttpStatus.OK)
  @RequireStaff(PROPOSERS, { stepUp: true })
  @StaffAudited('business_parameter.reject', {
    entity: 'staff_approval',
    idParam: 'proposalId',
    bodyFields: ['reason'],
  })
  @ApiOkResponse({ type: ParameterProposalResponse, description: 'Envuelto. No se publica nada' })
  async reject(
    @Param('proposalId') proposalId: string,
    @Body() body: RejectParameterChangeRequest,
    @Req() request: AppRequest,
  ): Promise<ParameterProposalResponse> {
    return ParameterProposalResponse.from(
      await this.decide.execute({
        id: proposalId,
        decision: 'rejected',
        reason: body.reason,
        staff: actorOf(request),
        roles: request.staff!.roles,
      }),
    );
  }
}
