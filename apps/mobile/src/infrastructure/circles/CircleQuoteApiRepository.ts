import { z } from 'zod';

import type { CircleQuoteRepositoryPort } from '@/domain/circles/ports/CircleQuoteRepositoryPort';
import type { CircleVisibility } from '@/domain/circles/value-objects/CircleVisibility';
import type { RecommendedCircle } from '@/domain/circles/RecommendedCircle';
import type { Cadence } from '@/domain/circles/MyCircleDetail';
import {
  InstallmentOption,
  type InstallmentQuote,
} from '@/domain/circles/value-objects/InstallmentOption';
import { type SlotsQuote } from '@/domain/circles/value-objects/Slot';
import type { HttpClientPort } from '@/domain/shared/ports/HttpClientPort';
import type { Money } from '@/domain/shared/value-objects/Money';

import { moneyDto, toMoney } from './moneyDto';
import { cadenceDto, slotsDto, toSlotsQuote } from './slotsDto';

/** DTO de GET /circles/installment-options (docs/api/circles.md). */

const installmentOptionsDto = z.object({
  payout: moneyDto,
  /** Cadencia en la que se calcularon; un backend anterior no la envía (COPAYNI-116). */
  cadence: cadenceDto.optional(),
  options: z.array(
    z.object({
      months: z.number().int().positive(),
      /** COPAYNI-125; un backend anterior solo envía `months`, que vale lo mismo. */
      turns: z.number().int().positive().optional(),
      installment: moneyDto,
      cadence: cadenceDto.optional(),
      unit: z.string().min(1).optional(),
      approximateDays: z.number().int().positive().optional(),
      /** Propuesto para R5; si el backend no lo envía, la opción no se restringe. */
      withinMonthlyLimit: z.boolean().optional(),
    }),
  ),
  /**
   * Montos cercanos que sí admiten alguna duración, cuando `options` viene vacío
   * (COPAYNI-125). Un backend anterior no los envía.
   */
  alternatives: z
    .array(
      z.object({
        payout: moneyDto,
        options: z.array(
          z.object({
            turns: z.number().int().positive(),
            installment: moneyDto,
          }),
        ),
      }),
    )
    .default([]),
});

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** DTO de GET /circles/recommended (docs/api/circles.md). */
const recommendedDto = z.object({
  items: z.array(
    z.object({
      circleId: z.string().min(1),
      payout: moneyDto,
      months: z.number().int().positive(),
      // Opcional: un backend anterior a COPAYNI-114 no la envía y se asume la mensual.
      cadence: cadenceDto.optional(),
      startsOn: z.string().regex(PERIOD),
      endsOn: z.string().regex(PERIOD),
      baseInstallment: moneyDto,
      adminFee: moneyDto,
      availableSlots: z.number().int().positive(),
      vacancies: z
        .array(
          z.object({
            position: z.number().int().positive(),
            payoutPeriod: z.string().regex(PERIOD),
          }),
        )
        .default([]),
    }),
  ),
});

/** Adaptador HTTP del descubrimiento y la cotización de un Game'ya. */
export class CircleQuoteApiRepository implements CircleQuoteRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  async listInstallmentOptions(
    payout: Money,
    cadence?: Cadence,
    signal?: AbortSignal,
  ): Promise<InstallmentQuote> {
    const dto = await this.http.get('/circles/installment-options', {
      query: {
        payoutAmount: payout.amount,
        currency: payout.currency,
        ...(cadence && { cadence }),
      },
      signal,
      parse: (data) => installmentOptionsDto.parse(data),
    });
    return {
      options: dto.options.map((option) =>
        InstallmentOption.create({
          turns: option.turns ?? option.months,
          installment: toMoney(option.installment),
          withinMonthlyLimit: option.withinMonthlyLimit,
          cadence: option.cadence ?? dto.cadence,
          unit: option.unit,
          approximateDays: option.approximateDays,
        }),
      ),
      // Los montos cercanos no se cotizan aquí: se enseñan para que la persona elija uno, y la
      // cotización vuelve a pedirse con ese monto. Por eso no se convierten en InstallmentOption.
      alternatives: dto.alternatives.map((alternative) => ({
        payout: toMoney(alternative.payout),
        options: alternative.options.map((option) => ({
          turns: option.turns,
          installment: toMoney(option.installment),
        })),
      })),
    };
  }

  async listRecommended(signal?: AbortSignal): Promise<RecommendedCircle[]> {
    const dto = await this.http.get('/circles/recommended', {
      signal,
      parse: (data) => recommendedDto.parse(data),
    });
    return dto.items.map((item) => ({
      ...item,
      payout: toMoney(item.payout),
      baseInstallment: toMoney(item.baseInstallment),
      adminFee: toMoney(item.adminFee),
    }));
  }

  async listSlots({
    payout,
    turns,
    cadence,
    signal,
    circleId,
    visibility,
  }: {
    payout: Money;
    turns: number;
    cadence?: Cadence;
    signal?: AbortSignal;
    circleId?: string | null;
    visibility?: CircleVisibility;
  }): Promise<SlotsQuote> {
    const dto = await this.http.get('/circles/slots', {
      query: {
        payoutAmount: payout.amount,
        months: turns,
        ...(circleId && { circleId }),
        currency: payout.currency,
        ...(cadence && { cadence }),
        // Solo cuando no es la pública: el servidor la supone, y mandarla siempre haría ruido.
        ...(visibility && visibility !== 'public' && { visibility }),
      },
      signal,
      parse: (data) => slotsDto.parse(data),
    });
    return toSlotsQuote(dto);
  }
}
