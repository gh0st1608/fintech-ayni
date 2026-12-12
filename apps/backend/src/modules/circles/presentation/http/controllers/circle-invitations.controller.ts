import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { type Principal } from '../../../../../shared/application/ports/access-token-verifier.port';
import { CurrentPrincipal } from '../../../../../shared/presentation/decorators/current-principal.decorator';
import {
  IssueCircleInvitationUseCase,
  ListCircleInvitationsUseCase,
  RevokeCircleInvitationUseCase,
} from '../../../application/use-cases/circle-invitations.use-cases';
import {
  CircleInvitationsResponse,
  IssuedInvitationResponse,
  IssueInvitationRequest,
} from '../dto/circle-invitations.dto';

/**
 * Invitar a una junta privada (COPAYNI-161).
 *
 * Los tres endpoints son **solo de quien abrió la junta**, por la decisión de negocio del
 * 2026-12-02: ningún otro miembro invita, aunque ya esté dentro. Quien no es miembro recibe el
 * mismo 404 que si la junta no existiera (COPAYNI-164); quien es miembro pero no la abrió recibe
 * 403, porque ya sabe que existe y lo que le falta es el permiso.
 */
@ApiTags('circles')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Falta el token o no es válido' })
@ApiNotFoundResponse({ description: 'CIRCLE_NOT_FOUND: no existe o no es tuya' })
@ApiForbiddenResponse({ description: 'NOT_CIRCLE_ORIGINATOR o CIRCLE_NOT_PRIVATE' })
@Controller({ path: 'circles/:circleId/invitations', version: '1' })
export class CircleInvitationsController {
  constructor(
    @Inject(IssueCircleInvitationUseCase)
    private readonly issueInvitation: IssueCircleInvitationUseCase,
    @Inject(ListCircleInvitationsUseCase)
    private readonly listInvitations: ListCircleInvitationsUseCase,
    @Inject(RevokeCircleInvitationUseCase)
    private readonly revokeInvitation: RevokeCircleInvitationUseCase,
  ) {}

  @Post()
  @ApiCreatedResponse({
    type: IssuedInvitationResponse,
    description:
      'Una invitación nueva, de un solo uso. Se pueden emitir más que turnos libres: la ' +
      'respuesta trae freeTurns y pending para que la pantalla lo advierta',
  })
  @ApiConflictResponse({
    description: 'INVITATION_NOT_USABLE con reason=expired: la junta ya empezó',
  })
  async issue(
    @CurrentPrincipal() principal: Principal,
    @Param('circleId', ParseUUIDPipe) circleId: string,
    @Body() body: IssueInvitationRequest,
  ): Promise<IssuedInvitationResponse> {
    const result = await this.issueInvitation.execute({
      circleId,
      userId: principal.userId,
      label: body.label,
    });
    return IssuedInvitationResponse.fromIssued(result);
  }

  @Get()
  @ApiOkResponse({
    type: CircleInvitationsResponse,
    description: 'Quién fue invitado, quién aceptó y quién falta',
  })
  async list(
    @CurrentPrincipal() principal: Principal,
    @Param('circleId', ParseUUIDPipe) circleId: string,
  ): Promise<CircleInvitationsResponse> {
    const view = await this.listInvitations.execute({ circleId, userId: principal.userId });
    return CircleInvitationsResponse.from(view);
  }

  @Delete(':invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Anulada: deja de servir' })
  @ApiConflictResponse({
    description:
      'INVITATION_NOT_USABLE con reason=already_used si alguien ya entró con ella, o ' +
      'reason=revoked si ya estaba anulada',
  })
  async revoke(
    @CurrentPrincipal() principal: Principal,
    @Param('circleId', ParseUUIDPipe) circleId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ): Promise<void> {
    await this.revokeInvitation.execute({ circleId, userId: principal.userId, invitationId });
  }
}
