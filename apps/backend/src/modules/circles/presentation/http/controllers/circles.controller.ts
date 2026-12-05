import {
  Body,
  Controller,
  Get,
  Headers,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { type Principal } from '../../../../../shared/application/ports/access-token-verifier.port';
import { ValidationError } from '../../../../../shared/errors/app-error';
import { CurrentPrincipal } from '../../../../../shared/presentation/decorators/current-principal.decorator';
import { GetAvailableSlotsUseCase } from '../../../application/use-cases/get-available-slots.use-case';
import { GetInstallmentOptionsUseCase } from '../../../application/use-cases/get-installment-options.use-case';
import {
  CIRCLE_TERMS_RESOLVER,
  type CircleTermsResolverPort,
} from '../../../../parameters/application/cycle-settings-resolver';
import { GetJoinConfigUseCase } from '../../../application/use-cases/get-join-config.use-case';
import { JoinCircleUseCase } from '../../../application/use-cases/join-circle.use-case';
import { ListRecommendedCirclesUseCase } from '../../../application/use-cases/list-recommended-circles.use-case';
import {
  InstallmentOptionsQuery,
  InstallmentOptionsResponse,
} from '../dto/installment-options.dto';
import { JoinCircleRequest, JoinCircleResponse } from '../dto/join-circle.dto';
import { JoinConfigResponse } from '../dto/join-config.response';
import { RecommendedCirclesResponse } from '../dto/recommended-circles.dto';
import { CurrencyQuery } from '../dto/currency.dto';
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
    @Inject(CIRCLE_TERMS_RESOLVER) private readonly termsSettings: CircleTermsResolverPort,
    @Inject(GetInstallmentOptionsUseCase)
    private readonly getInstallmentOptions: GetInstallmentOptionsUseCase,
    @Inject(GetAvailableSlotsUseCase) private readonly getAvailableSlots: GetAvailableSlotsUseCase,
    @Inject(JoinCircleUseCase) private readonly joinCircle: JoinCircleUseCase,
    @Inject(ListRecommendedCirclesUseCase)
    private readonly listRecommended: ListRecommendedCirclesUseCase,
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
}
