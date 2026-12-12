import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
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
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { type Principal } from '../../../../../shared/application/ports/access-token-verifier.port';
import { ValidationError } from '../../../../../shared/errors/app-error';
import { CurrentPrincipal } from '../../../../../shared/presentation/decorators/current-principal.decorator';
import {
  AcceptCircleInvitationUseCase,
  DeclineCircleInvitationUseCase,
  PreviewCircleInvitationUseCase,
} from '../../../application/use-cases/circle-invitation-entry.use-cases';
import { type Cadence } from '../../../domain/value-objects/cadence';
import { ClientCadences, CLIENT_CADENCES_HEADER } from '../client-cadences';
import { AcceptInvitationRequest, InvitationPreviewResponse } from '../dto/invitation-entry.dto';
import { JoinCircleResponse } from '../dto/join-circle.dto';

/** La genera el cliente una vez por borrador (en la app, un UUID) y la repite en los reintentos. */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,255}$/;

/** Lo único que el controlador usa de la respuesta de Express. */
interface StatusResponse {
  status(code: number): unknown;
}

/**
 * Entrar a una junta privada con la invitación que te enviaron (COPAYNI-162).
 *
 * Fuera de `circles/:circleId/...` a propósito, y no es una cuestión de gusto: quien abre una
 * invitación **no conoce el identificador de la junta** —tiene un código de ocho caracteres— y
 * tampoco debe conocerlo antes de que la invitación se compruebe, porque una junta privada no se
 * alcanza por su identificador (COPAYNI-164). El código es aquí la única llave, y la ruta lo
 * refleja.
 *
 * Los tres endpoints exigen sesión. No es una limitación de la implementación: entrar a una junta
 * crea un pagaré a nombre de una persona, así que la invitación se mira con sesión abierta. Lo que
 * el enlace sin sesión necesita —guardar el código hasta que haya sesión— es trabajo de la app.
 */
@ApiTags('circles')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Falta el token o no es válido' })
@ApiParam({
  name: 'code',
  example: 'R7KQ2MXH',
  description: 'Los ocho caracteres de la invitación, sin 0, O, 1, I ni L. No distingue mayúsculas',
})
@ApiBadRequestResponse({ description: 'El código no tiene la forma de una invitación' })
@ApiNotFoundResponse({ description: 'INVITATION_NOT_FOUND: no existe ninguna con ese código' })
@Controller({ path: 'invitations/:code', version: '1' })
export class InvitationsController {
  constructor(
    @Inject(PreviewCircleInvitationUseCase)
    private readonly preview: PreviewCircleInvitationUseCase,
    @Inject(AcceptCircleInvitationUseCase)
    private readonly accept: AcceptCircleInvitationUseCase,
    @Inject(DeclineCircleInvitationUseCase)
    private readonly decline: DeclineCircleInvitationUseCase,
  ) {}

  @ApiHeader({
    name: CLIENT_CADENCES_HEADER,
    required: false,
    description: 'Cadencias que la app sabe mostrar; sin la cabecera, solo la mensual',
  })
  @Get()
  @ApiOkResponse({
    type: InvitationPreviewResponse,
    description:
      'Las condiciones antes de decidir, o el motivo por el que no hay nada que decidir. No ' +
      'consume la invitación: mirarla dos veces da lo mismo. Envuelto en { success, data, traceId }',
  })
  async show(
    @CurrentPrincipal() principal: Principal,
    @Param('code') code: string,
    @ClientCadences() cadences: Cadence[],
  ): Promise<InvitationPreviewResponse> {
    return InvitationPreviewResponse.from(
      await this.preview.execute({ code, principal, supported: cadences }),
    );
  }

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
  @Post('accept')
  @ApiCreatedResponse({
    type: JoinCircleResponse,
    description: 'Dentro, con el precio congelado y el pagaré de cualquier unión. Envuelto',
  })
  @ApiOkResponse({ type: JoinCircleResponse, description: 'Reintento: la unión ya existía' })
  @ApiConflictResponse({
    description:
      'INVITATION_NOT_USABLE (details.reason: already_used, revoked, declined o expired), o ' +
      'los de cualquier unión: SLOT_TAKEN, ALREADY_MEMBER, CIRCLE_ALREADY_STARTED, ' +
      'IDEMPOTENCY_KEY_REUSED o MEMBER_BLOCKED',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Lo que la invitación no exime: NATIONAL_ID_REQUIRED, MONTHLY_LIMIT_EXCEEDED, ' +
      'PAYOUT_METHOD_REQUIRED, PAYOUT_METHOD_LIMIT_EXCEEDED, SLOT_NOT_ALLOWED (details.reason) ' +
      'o SLOT_OUT_OF_RANGE. La invitación vuelve a servir: se suelta cuando la unión falla',
  })
  async acceptInvitation(
    @CurrentPrincipal() principal: Principal,
    @Param('code') code: string,
    @ClientCadences() cadences: Cadence[],
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: AcceptInvitationRequest,
    @Res({ passthrough: true }) response: StatusResponse,
  ): Promise<JoinCircleResponse> {
    if (!idempotencyKey || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
      throw new ValidationError('Falta Idempotency-Key o no es válida', {
        'Idempotency-Key': 'invalid',
      });
    }
    const result = await this.accept.execute({
      code,
      principal,
      position: body.position,
      termsVersion: body.termsVersion,
      idempotencyKey,
      supported: cadences,
    });
    if (!result.created) response.status(HttpStatus.OK);
    return JoinCircleResponse.from(result);
  }

  @Post('decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'Rechazada: deja de servir y quien invitó lo ve. No se guarda quién rechazó, solo cuándo',
  })
  @ApiConflictResponse({
    description:
      'INVITATION_NOT_USABLE (details.reason: already_used, revoked o declined): ya terminó de ' +
      'otra forma, y eso no es contestar',
  })
  async declineInvitation(
    @CurrentPrincipal() principal: Principal,
    @Param('code') code: string,
  ): Promise<void> {
    await this.decline.execute({ code, principal });
  }
}
