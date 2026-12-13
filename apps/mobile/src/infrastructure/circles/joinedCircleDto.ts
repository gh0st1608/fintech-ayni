import { z } from 'zod';

import type { JoinedCircle } from '@/domain/circles/JoinedCircle';
import { Money } from '@/domain/shared/value-objects/Money';

import { moneyDto, toMoney } from './moneyDto';
import { SLOT_TYPE_BY_DTO } from './slotsDto';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * DTO de una unión confirmada (docs/api/circles.md).
 *
 * Aparte del adaptador desde COPAYNI-162 porque son dos los caminos que la crean: unirse
 * (`POST /circles/join`) y entrar con una invitación (`POST /invitations/:code/accept`), que
 * responde esta misma forma porque **es la misma unión**. Un segundo parseo del mismo contrato
 * sería un segundo sitio donde las cuotas o la retención se interpretaran de otra manera.
 */
export const joinedCircleDto = z.object({
  circleId: z.string().min(1),
  startsOn: z.string().regex(PERIOD),
  payout: moneyDto,
  months: z.number().int().positive(),
  position: z.number().int().positive(),
  payoutPeriod: z.string().regex(PERIOD),
  type: z.enum(['fastest_payout', 'lowest_fees', 'highest_return']),
  installments: z.array(moneyDto).min(1),
  netPayout: moneyDto,
  /** COPAYNI-59; un backend anterior no lo envía. */
  catchUp: moneyDto.optional(),
  /** COPAYNI-60; un backend anterior no lo envía. */
  retention: moneyDto.optional(),
  created: z.boolean(),
});

export function toJoinedCircle(dto: z.infer<typeof joinedCircleDto>): JoinedCircle {
  return {
    ...dto,
    payout: toMoney(dto.payout),
    type: SLOT_TYPE_BY_DTO[dto.type],
    installments: dto.installments.map(toMoney),
    netPayout: toMoney(dto.netPayout),
    catchUp: dto.catchUp ? toMoney(dto.catchUp) : Money.of(0, dto.payout.currency),
    retention: dto.retention ? toMoney(dto.retention) : Money.of(0, dto.payout.currency),
  };
}
