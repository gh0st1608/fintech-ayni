import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { ListSavingPlansUseCase, QuoteSavingPlanUseCase } from '../application/saving.use-cases';
import { SavingPlansResponse, SavingQuoteQuery, SavingQuoteResponse } from './savings.dto';

/** Programa de ahorro con cashback (COPAYNI-32 y 33, docs/api/savings.md). */
@ApiTags('savings')
@ApiBearerAuth()
@Controller({ path: 'savings/plans', version: '1' })
export class SavingsController {
  constructor(
    @Inject(ListSavingPlansUseCase) private readonly listPlans: ListSavingPlansUseCase,
    @Inject(QuoteSavingPlanUseCase) private readonly quotePlan: QuoteSavingPlanUseCase,
  ) {}

  @Get()
  @ApiOkResponse({
    type: SavingPlansResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async plans(): Promise<SavingPlansResponse> {
    const { plans, durations } = await this.listPlans.execute();
    return SavingPlansResponse.from(plans, durations);
  }

  @Get(':id/quote')
  @ApiOkResponse({
    type: SavingQuoteResponse,
    description: 'Envuelto en { success, data, traceId }',
  })
  @ApiBadRequestResponse({ description: 'months ausente o no ofrecido (VALIDATION_ERROR)' })
  @ApiNotFoundResponse({ description: 'SAVING_PLAN_NOT_FOUND' })
  @ApiUnauthorizedResponse({ description: 'Sin token o token inválido (UNAUTHORIZED)' })
  async quote(
    @Param('id') id: string,
    @Query() query: SavingQuoteQuery,
  ): Promise<SavingQuoteResponse> {
    return SavingQuoteResponse.from(await this.quotePlan.execute(id, query.months));
  }
}
