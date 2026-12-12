import { z } from 'zod';

import type { Cadence } from '@/domain/circles/MyCircleDetail';
import {
  Slot,
  type SlotRestriction,
  type SlotsQuote,
  type SlotType,
} from '@/domain/circles/value-objects/Slot';
import { Money } from '@/domain/shared/value-objects/Money';

import { moneyDto, toMoney } from './moneyDto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const cadenceDto = z.enum(['monthly', 'biweekly', 'weekly']);

export const SLOT_TYPE_BY_DTO = {
  fastest_payout: 'fastestPayout',
  lowest_fees: 'lowestFees',
  highest_return: 'highestReturn',
} as const satisfies Record<string, SlotType>;

const RESTRICTION_BY_DTO = {
  trust_required: 'trustRequired',
  identity_required: 'identityRequired',
  income_required: 'incomeRequired',
} as const satisfies Record<string, SlotRestriction>;

/**
 * DTO de los turnos de una junta (docs/api/circles.md).
 *
 * Vive aparte de los adaptadores desde COPAYNI-162 porque lo leen **dos** caminos: cotizar una
 * unión (`GET /circles/slots`) y abrir una invitación (`GET /invitations/:code`), que responde
 * esta misma forma a propósito. Lo que hay que ver antes de aceptar una invitación es lo mismo
 * que antes de unirse, y dos lecturas distintas del mismo contrato serían dos sitios donde los
 * precios se interpretaran de otra manera.
 */
export const slotsDto = z.object({
  /** Círculo ofrecido; `null` si es uno nuevo. */
  circleId: z.string().min(1).nullable(),
  payout: moneyDto,
  months: z.number().int().positive(),
  /** Condiciones reales de la junta (COPAYNI-116); un backend anterior no las envía. */
  turns: z.number().int().positive().optional(),
  /** Cuota base de la junta (COPAYNI-162); un backend anterior no la envía. */
  baseInstallment: moneyDto.optional(),
  cadence: cadenceDto.optional(),
  unit: z.string().min(1).optional(),
  startsOn: z.string().min(1).optional(),
  endsOn: z.string().min(1).optional(),
  startsOnDate: z.string().regex(DAY).optional(),
  endsOnDate: z.string().regex(DAY).optional(),
  durationDays: z.number().int().positive().optional(),
  slots: z.array(
    z.object({
      position: z.number().int().positive(),
      payoutPeriod: z.string(),
      /** Día real de cobro (COPAYNI-116); un backend anterior no lo envía. */
      payoutOn: z.string().regex(DAY).optional(),
      type: z.enum(['fastest_payout', 'lowest_fees', 'highest_return']),
      fee: moneyDto,
      discount: moneyDto,
      /** COPAYNI-59; un backend anterior no lo envía. */
      catchUp: moneyDto.optional(),
      /** COPAYNI-60; un backend anterior no los envía. */
      retention: moneyDto.optional(),
      notAllowedReason: z
        .enum(['trust_required', 'identity_required', 'income_required'])
        .nullable()
        .optional(),
      available: z.boolean(),
    }),
  ),
});

export type SlotsDto = z.infer<typeof slotsDto>;

/** Los turnos de la respuesta, ya en el dominio. Las fechas y la duración vienen del servidor. */
export function toSlotsQuote(dto: SlotsDto): SlotsQuote {
  const turns = dto.turns ?? dto.months;
  const payout = toMoney(dto.payout);
  return {
    circleId: dto.circleId,
    payout,
    /*
     * La cuota base, o el reparto exacto del pozo si el servidor no la envía. Dividir aquí es
     * seguro y no es calcular un precio: una junta solo existe si su pozo se reparte exacto entre
     * sus turnos, y es la misma cifra que da `installment-options`. Los precios de verdad —el
     * fee, el descuento, la puesta al día— siguen llegando hechos.
     */
    baseInstallment: dto.baseInstallment
      ? toMoney(dto.baseInstallment)
      : Money.of(Math.round(payout.amount / turns), payout.currency),
    cadence: (dto.cadence ?? 'monthly') as Cadence,
    unit: dto.unit ?? 'Mes',
    turns,
    // Un backend anterior no envía las fechas reales; en mensual el arranque es el día 1.
    startsOnDate: dto.startsOnDate ?? `${dto.startsOn}-01`,
    endsOnDate: dto.endsOnDate ?? `${dto.endsOn ?? dto.startsOn}-01`,
    durationDays: dto.durationDays ?? turns * 30,
    slots: dto.slots.map((slot) =>
      Slot.create({
        position: slot.position,
        payoutPeriod: slot.payoutPeriod,
        payoutOn: slot.payoutOn,
        type: SLOT_TYPE_BY_DTO[slot.type],
        fee: toMoney(slot.fee),
        discount: toMoney(slot.discount),
        available: slot.available,
        circleId: dto.circleId,
        ...(slot.catchUp && { catchUp: toMoney(slot.catchUp) }),
        ...(slot.retention && { retention: toMoney(slot.retention) }),
        notAllowedReason: slot.notAllowedReason ? RESTRICTION_BY_DTO[slot.notAllowedReason] : null,
      }),
    ),
  };
}
