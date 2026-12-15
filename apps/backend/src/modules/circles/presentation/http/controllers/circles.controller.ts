import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { type Principal } from '../../../../../shared/application/ports/access-token-verifier.port';
import { ValidationError } from '../../../../../shared/errors/app-error';
import { CurrentPrincipal } from '../../../../../shared/presentation/decorators/current-principal.decorator';
import { GetAvailableSlotsUseCase } from '../../../application/use-cases/get-available-slots.use-case';
import { ListCircleAlternativesUseCase } from '../../../application/use-cases/list-circle-alternatives.use-case';
import { GetInstallmentOptionsUseCase } from '../../../application/use-cases/get-installment-options.use-case';
import {
  CIRCLE_TERMS_RESOLVER,
  type CircleTermsResolverPort,
} from '../../../../parameters/application/cycle-settings-resolver';
import { GetOriginationPermissionUseCase } from '../../../application/use-cases/get-origination-permission.use-case';
import { GetJoinConfigUseCase } from '../../../application/use-cases/get-join-config.use-case';
import {
  GetMyCircleQueueUseCase,
  JoinCircleQueueUseCase,
  LeaveCircleQueueUseCase,
} from '../../../application/use-cases/circle-queue.use-cases';
import { JoinCircleUseCase } from '../../../application/use-cases/join-circle.use-case';
import { ListRecommendedCirclesUseCase } from '../../../application/use-cases/list-recommended-circles.use-case';
import {
  InstallmentOptionsQuery,
  InstallmentOptionsResponse,
} from '../dto/installment-options.dto';
import { CircleQueueResponse, JoinCircleQueueRequest } from '../dto/circle-queue.dto';
import { JoinCircleRequest, JoinCircleResponse } from '../dto/join-circle.dto';
import { JoinConfigResponse } from '../dto/join-config.response';
import { OriginationPermissionsResponse } from '../dto/origination-permission.dto';
import { RecommendedCirclesResponse } from '../dto/recommended-circles.dto';
import { CurrencyQuery } from '../dto/currency.dto';
import { AlternativesQuery, AlternativesResponse } from '../dto/alternatives.dto';
import { SlotsQuery, SlotsResponse } from '../dto/slots.dto';
import { Cadence } from '../../../domain/value-objects/cadence';
import { ClientCadences, CLIENT_CADENCES_HEADER } from '../client-cadences';

/** La genera el cliente una vez por borrador (en la app, un UUID) y la repite en los reintentos. */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,255}$/;

/** Lo único que el controlador usa de la respuesta de Express. */
interface StatusResponse {
  status(code: number): unknown;
}

@ApiTags('circles')
@ApiBearerAuth()
@Controller({ path: 'circles', version: '1' })
export class CirclesController {
  constructor(
    @Inject(GetJoinConfigUseCase) private readonly getJoinConfig: GetJoinConfigUseCase,
    @Inject(GetOriginationPermissionUseCase)
    private readonly getOriginationPermission: GetOriginationPermissionUseCase,
    @Inject(CIRCLE_TERMS_RESOLVER) private readonly termsSettings: CircleTermsResolverPort,
    @Inject(GetInstallmentOptionsUseCase)
    private readonly getInstallmentOptions: GetInstallmentOptionsUseCase,
    @Inject(GetAvailableSlotsUseCase) private readonly getAvailableSlots: GetAvailableSlotsUseCase,
    @Inject(ListCircleAlternativesUseCase)
    private readonly listAlternatives: ListCircleAlternativesUseCase,
    @Inject(JoinCircleUseCase) private readonly joinCircle: JoinCircleUseCase,
    @Inject(ListRecommendedCirclesUseCase)
    private readonly listRecommended: ListRecommendedCirclesUseCase,
    @Inject(JoinCircleQueueUseCase) private readonly joinQueue: JoinCircleQueueUseCase,
    @Inject(LeaveCircleQueueUseCase) private readonly leaveQueue: LeaveCircleQueueUseCase,
    @Inject(GetMyCircleQueueUseCase) private readonly myQueue: GetMyCircleQueueUseCase,
  ) {}

  @Get('join-config')
  @ApiOkResponse({
    type: JoinConfigResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiBadRequestResponse({ description: 'Moneda no habilitada (VALIDATION_ERROR, currency)' })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async joinConfig(
    @CurrentPrincipal() principal: Principal,
    @Query() query: CurrencyQuery,
    @ClientCadences() cadences: Cadence[],
  ): Promise<JoinConfigResponse> {
    // La versión **vigente** (COPAYNI-133): es la que la app tiene que mostrar y la que `unirse`
    // va a exigir, así que las dos lecturas pasan por el mismo puerto.
    const [config, { version }] = await Promise.all([
      this.getJoinConfig.execute(principal, query.currency, cadences),
      this.termsSettings.current(),
    ]);
    return JoinConfigResponse.from(config, version);
  }

  /**
   * Si puedo abrir una junta y qué me falta para poder hacerlo (COPAYNI-154).
   *
   * Se pregunta **al abrir el flujo de crear**, no al confirmarlo: responde lo mismo que
   * respondería el 422 de `POST /circles/join` con `intent=originate`, y por eso devuelve el
   * motivo con sus dos cifras en lugar de un sí o un no.
   *
   * Aparte de `join-config` porque cuesta tres lecturas del historial de la persona y
   * `join-config` lo abre también quien solo va a unirse a una junta que ya existe.
   */
  @Get('origination')
  @ApiOkResponse({
    type: OriginationPermissionsResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async origination(
    @CurrentPrincipal() principal: Principal,
  ): Promise<OriginationPermissionsResponse> {
    return OriginationPermissionsResponse.from(
      await this.getOriginationPermission.execute(principal),
    );
  }

  @ApiHeader({
    name: CLIENT_CADENCES_HEADER,
    required: false,
    description:
      'Cadencias que la app sabe mostrar, separadas por comas (monthly, biweekly, weekly). ' +
      'Sin la cabecera, el servidor solo ofrece mensuales: es lo que entiende la app publicada ' +
      '(COPAYNI-115).',
  })
  @Get('recommended')
  @ApiOkResponse({
    type: RecommendedCirclesResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async recommended(
    @CurrentPrincipal() principal: Principal,
    @ClientCadences() cadences: Cadence[],
  ): Promise<RecommendedCirclesResponse> {
    return RecommendedCirclesResponse.from(await this.listRecommended.execute(principal, cadences));
  }

  @ApiHeader({
    name: CLIENT_CADENCES_HEADER,
    required: false,
    description:
      'Cadencias que la app sabe mostrar, separadas por comas (monthly, biweekly, weekly). ' +
      'Sin la cabecera, las cuotas se calculan en mensual (COPAYNI-115).',
  })
  @Get('installment-options')
  @ApiOkResponse({
    type: InstallmentOptionsResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiBadRequestResponse({
    description: 'payoutAmount ausente o no entero, o moneda no habilitada (VALIDATION_ERROR)',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Payout fuera del rango o del salto permitidos (PAYOUT_NOT_ALLOWED)',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async installmentOptions(
    @CurrentPrincipal() principal: Principal,
    @Query() query: InstallmentOptionsQuery,
    @ClientCadences() cadences: Cadence[],
  ): Promise<InstallmentOptionsResponse> {
    return InstallmentOptionsResponse.from(
      await this.getInstallmentOptions.execute(
        principal,
        query.payoutAmount,
        query.currency,
        query.cadence,
        cadences,
      ),
    );
  }

  @ApiHeader({
    name: CLIENT_CADENCES_HEADER,
    required: false,
    description:
      'Cadencias que la app sabe mostrar, separadas por comas (monthly, biweekly, weekly). ' +
      'Sin la cabecera, el servidor solo ofrece mensuales: es lo que entiende la app publicada ' +
      '(COPAYNI-115).',
  })
  @Get('slots')
  @ApiOkResponse({ type: SlotsResponse, description: 'Envuelto en { success, data, traceId }' })
  @ApiBadRequestResponse({
    description:
      'payoutAmount o months ausentes, months no ofrecido o circleId con otras condiciones (VALIDATION_ERROR)',
  })
  @ApiNotFoundResponse({ description: 'circleId inexistente (CIRCLE_NOT_FOUND)' })
  @ApiConflictResponse({
    description: 'Con circleId: ALREADY_MEMBER o CIRCLE_ALREADY_STARTED (empezó sin vacantes)',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Payout fuera del rango o del salto permitidos (PAYOUT_NOT_ALLOWED)',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async slots(
    @CurrentPrincipal() principal: Principal,
    @Query() query: SlotsQuery,
    @ClientCadences() cadences: Cadence[],
  ): Promise<SlotsResponse> {
    return SlotsResponse.from(
      await this.getAvailableSlots.execute(
        principal,
        query.payoutAmount,
        query.months,
        query.circleId,
        query.currency,
        query.cadence,
        cadences,
        query.visibility,
      ),
    );
  }

  @ApiHeader({
    name: CLIENT_CADENCES_HEADER,
    required: false,
    description:
      'Cadencias que la app sabe mostrar, separadas por comas (monthly, biweekly, weekly). ' +
      'Sin la cabecera, el servidor solo ofrece mensuales: es lo que entiende la app publicada ' +
      '(COPAYNI-115).',
  })
  @Get('alternatives')
  @ApiOperation({
    summary: 'Juntas abiertas del mismo monto en otra duración (COPAYNI-155)',
    description:
      'Para quien pidió una combinación que todavía no existe, es decir cuando slots respondió ' +
      'match: "new". Devuelve las juntas abiertas con ese mismo pozo y esa misma frecuencia en ' +
      'otras duraciones que su configuración admite, ordenadas por cuántos integrantes les ' +
      'faltan. No se ofrece ninguna cuya cuota base pase su límite mensual de pay-in.',
  })
  @ApiOkResponse({
    type: AlternativesResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiBadRequestResponse({
    description: 'payoutAmount o months ausentes, o moneda no habilitada (VALIDATION_ERROR)',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Payout fuera del rango o del salto permitidos (PAYOUT_NOT_ALLOWED)',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async alternatives(
    @CurrentPrincipal() principal: Principal,
    @Query() query: AlternativesQuery,
    @ClientCadences() cadences: Cadence[],
  ): Promise<AlternativesResponse> {
    return AlternativesResponse.from(
      await this.listAlternatives.execute(
        principal,
        query.payoutAmount,
        query.months,
        query.currency,
        query.cadence,
        cadences,
      ),
    );
  }

  @Post('join')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Una por borrador, de 16 a 255 caracteres [A-Za-z0-9_-]; se repite al reintentar',
  })
  @ApiCreatedResponse({ type: JoinCircleResponse, description: 'Unión creada. Envuelto' })
  @ApiOkResponse({ type: JoinCircleResponse, description: 'Reintento: la unión ya existía' })
  @ApiBadRequestResponse({
    description:
      'Cuerpo o Idempotency-Key inválidos, duración no ofrecida o círculo con otras condiciones (VALIDATION_ERROR)',
  })
  @ApiNotFoundResponse({ description: 'circleId inexistente (CIRCLE_NOT_FOUND)' })
  @ApiConflictResponse({
    description:
      'SLOT_TAKEN, ALREADY_MEMBER, CIRCLE_ALREADY_STARTED, VACANCY_CLOSED, IDEMPOTENCY_KEY_REUSED o MEMBER_BLOCKED (details: amountDue, currency)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PAYOUT_NOT_ALLOWED, SLOT_OUT_OF_RANGE, NATIONAL_ID_REQUIRED, MONTHLY_LIMIT_EXCEEDED, PAYOUT_METHOD_REQUIRED, PAYOUT_METHOD_LIMIT_EXCEEDED o SLOT_NOT_ALLOWED (details: reason)',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async join(
    @CurrentPrincipal() principal: Principal,
    @ClientCadences() cadences: Cadence[],
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: JoinCircleRequest,
    @Res({ passthrough: true }) response: StatusResponse,
  ): Promise<JoinCircleResponse> {
    if (!idempotencyKey || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
      throw new ValidationError('Falta Idempotency-Key o no es válida', {
        'Idempotency-Key': 'invalid',
      });
    }
    const result = await this.joinCircle.execute({
      ...body,
      userId: principal.userId,
      idempotencyKey,
      supportedCadences: cadences.map(({ id }) => id),
    });
    if (!result.created) response.status(HttpStatus.OK);
    return JoinCircleResponse.from(result);
  }

  @Post('queue')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Una por borrador, de 16 a 255 caracteres [A-Za-z0-9_-]; se repite al reintentar',
  })
  @ApiHeader({
    name: CLIENT_CADENCES_HEADER,
    required: false,
    description: 'Cadencias que la app sabe mostrar; sin la cabecera, solo la mensual',
  })
  @ApiCreatedResponse({
    type: CircleQueueResponse,
    description:
      'Espera creada; status=born si esta petición completó la cola y la junta nació. Envuelto',
  })
  @ApiOkResponse({ type: CircleQueueResponse, description: 'Reintento: la espera ya existía' })
  @ApiBadRequestResponse({
    description:
      'Cuerpo o Idempotency-Key inválidos, duración no ofrecida o términos no vigentes (VALIDATION_ERROR)',
  })
  @ApiConflictResponse({
    description:
      'CIRCLE_QUEUE_DISABLED (el modo es immediate), SLOT_TAKEN (ese turno ya lo espera otra ' +
      'persona), ALREADY_QUEUED (ya esperas en una cola), IDEMPOTENCY_KEY_REUSED o MEMBER_BLOCKED',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PAYOUT_NOT_ALLOWED, SLOT_OUT_OF_RANGE, SLOT_NOT_ALLOWED, ORIGINATE_NOT_ALLOWED (al abrir ' +
      'la cesta), NATIONAL_ID_REQUIRED, MONTHLY_LIMIT_EXCEEDED o PAYOUT_METHOD_REQUIRED',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async joinCircleQueue(
    @CurrentPrincipal() principal: Principal,
    @ClientCadences() cadences: Cadence[],
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: JoinCircleQueueRequest,
    @Res({ passthrough: true }) response: StatusResponse,
  ): Promise<CircleQueueResponse> {
    if (!idempotencyKey || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
      throw new ValidationError('Falta Idempotency-Key o no es válida', {
        'Idempotency-Key': 'invalid',
      });
    }
    const result = await this.joinQueue.execute({
      ...body,
      userId: principal.userId,
      idempotencyKey,
      supportedCadences: cadences.map(({ id }) => id),
    });
    if (!result.created) response.status(HttpStatus.OK);
    return CircleQueueResponse.from(result);
  }

  @Get('queue/mine')
  @ApiOkResponse({
    type: CircleQueueResponse,
    description: 'La cola en la que se espera, o null si no se espera en ninguna. Envuelto',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async myCircleQueue(
    @CurrentPrincipal() principal: Principal,
  ): Promise<CircleQueueResponse | null> {
    const result = await this.myQueue.execute(principal.userId);
    return result && CircleQueueResponse.from(result);
  }

  @Delete('queue/mine')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Se salió de la cola y su turno quedó libre' })
  @ApiNotFoundResponse({ description: 'No se espera en ninguna cola (QUEUE_ENTRY_NOT_FOUND)' })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async leaveCircleQueue(@CurrentPrincipal() principal: Principal): Promise<void> {
    await this.leaveQueue.execute(principal.userId);
  }
}
