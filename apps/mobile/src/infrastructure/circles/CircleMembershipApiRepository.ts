import { z } from 'zod';

import type { JoinCircleRequest, JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { MyCirclesPage, MyCircleStatus } from '@/domain/circles/MyCircle';
import type { MyCircleDetail } from '@/domain/circles/MyCircleDetail';
import type { CircleMembershipRepositoryPort } from '@/domain/circles/ports/CircleMembershipRepositoryPort';
import {
  CIRCLE_VISIBILITIES,
  DEFAULT_CIRCLE_VISIBILITY,
} from '@/domain/circles/value-objects/CircleVisibility';
import type { StartDecision, StartProposal } from '@/domain/circles/StartProposal';
import type { HttpClientPort } from '@/domain/shared/ports/HttpClientPort';

import { SLOT_TYPE_BY_DTO } from './CircleQuoteApiRepository';
import { Money } from '@/domain/shared/value-objects/Money';

import { moneyDto, toMoney } from './moneyDto';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const slotTypeDto = z.enum(['fastest_payout', 'lowest_fees', 'highest_return']);

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** DTO de GET /me/circles/:id (docs/api/circles.md, COPAYNI-88). */
const myCircleDetailDto = z.object({
  circleId: z.string().min(1),
  state: z.enum(['collecting', 'approving', 'contributing', 'paused', 'cancelled', 'finished']),
  payout: moneyDto,
  // `turnCount`, `cadence` y las fechas reales son el contrato de cadencias (COPAYNI-117). El
  // alias `months` que sigue enviando el servidor no se lee: la app habla de turnos.
  turnCount: z.number().int().positive(),
  cadence: z.enum(['monthly', 'biweekly', 'weekly']),
  /*
   * Los dos son opcionales y caen en «pública» y «no la abrí» (COPAYNI-161): una app publicada
   * contra un servidor que todavía no manda los campos no debe quedarse sin pantalla de detalle,
   * y «no sé» se parece mucho más a «no» que a lo contrario en los dos casos. Lo que se pierde
   * así es el acceso a las invitaciones, no una garantía: la de verdad la pone el backend, que
   * responde 403 a quien no abrió la junta.
   */
  visibility: z.enum(CIRCLE_VISIBILITIES).optional(),
  originatedByMe: z.boolean().optional(),
  startsOn: z.string().regex(PERIOD),
  startsOnDate: z.string().regex(DATE),
  endsOn: z.string().regex(PERIOD),
  endsOnDate: z.string().regex(DATE),
  currentPeriod: z.string().regex(PERIOD).nullable(),
  currentTurn: z.number().int().positive().nullable(),
  position: z.number().int().positive(),
  payoutPeriod: z.string().regex(PERIOD),
  type: slotTypeDto,
  installments: z.array(moneyDto).min(1),
  netPayout: moneyDto,
  retention: moneyDto,
  nextDue: z
    .object({
      installmentId: z.string().min(1),
      period: z.string().regex(PERIOD),
      dueOn: z.string().regex(DATE),
      amount: moneyDto,
      status: z.enum(['pending', 'overdue']),
    })
    .nullable(),
  turns: z.array(
    z.object({
      position: z.number().int().positive(),
      turn: z.number().int().positive(),
      period: z.string().regex(PERIOD),
      payoutOn: z.string().regex(DATE),
      memberName: z.string().nullable(),
      isMe: z.boolean(),
      status: z.enum(['paid', 'current', 'upcoming', 'vacant']),
    }),
  ),
});

/** DTO de POST /circles/join (docs/api/circles.md). */
const joinedCircleDto = z.object({
  circleId: z.string().min(1),
  startsOn: z.string().regex(PERIOD),
  payout: moneyDto,
  months: z.number().int().positive(),
  position: z.number().int().positive(),
  payoutPeriod: z.string().regex(PERIOD),
  type: slotTypeDto,
  installments: z.array(moneyDto).min(1),
  netPayout: moneyDto,
  /** COPAYNI-59; un backend anterior no lo envía. */
  catchUp: moneyDto.optional(),
  /** COPAYNI-60; un backend anterior no lo envía. */
  retention: moneyDto.optional(),
  created: z.boolean(),
});

const startTermsDto = z.object({
  payout: moneyDto,
  baseInstallment: moneyDto,
  months: z.number().int().positive(),
});

/** DTO de GET /me/circles/start-proposals (docs/api/circles.md). */
const startProposalsDto = z.object({
  items: z.array(
    z.object({
      circleId: z.string().min(1),
      round: z.number().int().positive(),
      current: startTermsDto,
      proposed: startTermsDto,
      position: z.number().int().positive(),
      netPayout: moneyDto,
      firstInstallment: moneyDto,
      totalPaid: moneyDto,
      respondBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      decision: z.enum(['accepted', 'withdrawn']).nullable(),
    }),
  ),
});

const toStartTerms = (dto: z.infer<typeof startTermsDto>) => ({
  payout: toMoney(dto.payout),
  baseInstallment: toMoney(dto.baseInstallment),
  months: dto.months,
});

/** DTO de GET /me/circles (docs/api/circles.md). */
const myCirclesDto = z.object({
  items: z.array(
    z.object({
      circleId: z.string().min(1),
      status: z.enum(['active', 'finished']),
      payout: moneyDto,
      months: z.number().int().positive(),
      /** COPAYNI-120; un backend anterior no la envía y se asume mensual. */
      cadence: z.enum(['monthly', 'biweekly', 'weekly']).optional(),
      startsOn: z.string().regex(PERIOD),
      endsOn: z.string().regex(PERIOD),
      position: z.number().int().positive(),
      payoutPeriod: z.string().regex(PERIOD),
      type: slotTypeDto,
      installments: z.array(moneyDto).min(1),
      adminFee: moneyDto,
      netPayout: moneyDto,
      joinedAt: z.iso.datetime({ offset: true }),
      expelled: z.boolean(),
    }),
  ),
  nextCursor: z.string().min(1).nullable(),
});

/** Adaptador HTTP de las membresías: unirse (COPAYNI-31) y mis círculos (COPAYNI-26). */
export class CircleMembershipApiRepository implements CircleMembershipRepositoryPort {
  constructor(private readonly http: HttpClientPort) {}

  async join(request: JoinCircleRequest, idempotencyKey: string): Promise<JoinedCircle> {
    const dto = await this.http.post('/circles/join', {
      idempotencyKey,
      body: {
        circleId: request.circleId,
        payoutAmount: request.payout.amount,
        currency: request.payout.currency,
        months: request.months,
        position: request.position,
        termsVersion: request.termsVersion,
        /*
         * Solo viajan al abrir una privada (COPAYNI-161). El backend ignora `visibility` sin
         * `originate`, así que o van las dos o no va ninguna; mandarlas en el camino público
         * encendería puertas que ese camino hoy no comprueba.
         */
        ...(request.intent && { intent: request.intent }),
        ...(request.visibility && { visibility: request.visibility }),
      },
      parse: (data) => joinedCircleDto.parse(data),
    });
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

  async listMine(
    status: MyCircleStatus,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<MyCirclesPage> {
    const dto = await this.http.get('/me/circles', {
      query: { status, cursor },
      signal,
      parse: (data) => myCirclesDto.parse(data),
    });
    return {
      items: dto.items.map((item) => ({
        ...item,
        payout: toMoney(item.payout),
        type: SLOT_TYPE_BY_DTO[item.type],
        installments: item.installments.map(toMoney),
        adminFee: toMoney(item.adminFee),
        netPayout: toMoney(item.netPayout),
        joinedAt: new Date(item.joinedAt),
      })),
      nextCursor: dto.nextCursor,
    };
  }

  async getMine(circleId: string, signal?: AbortSignal): Promise<MyCircleDetail> {
    const dto = await this.http.get(`/me/circles/${encodeURIComponent(circleId)}`, {
      signal,
      parse: (data) => myCircleDetailDto.parse(data),
    });
    return {
      ...dto,
      payout: toMoney(dto.payout),
      type: SLOT_TYPE_BY_DTO[dto.type],
      installments: dto.installments.map(toMoney),
      netPayout: toMoney(dto.netPayout),
      retention: toMoney(dto.retention),
      nextDue: dto.nextDue && { ...dto.nextDue, amount: toMoney(dto.nextDue.amount) },
      visibility: dto.visibility ?? DEFAULT_CIRCLE_VISIBILITY,
      originatedByMe: dto.originatedByMe ?? false,
    };
  }

  async listStartProposals(signal?: AbortSignal): Promise<StartProposal[]> {
    const { items } = await this.http.get('/me/circles/start-proposals', {
      signal,
      parse: (data) => startProposalsDto.parse(data),
    });
    return items.map((item) => ({
      ...item,
      current: toStartTerms(item.current),
      proposed: toStartTerms(item.proposed),
      netPayout: toMoney(item.netPayout),
      firstInstallment: toMoney(item.firstInstallment),
      totalPaid: toMoney(item.totalPaid),
    }));
  }

  async respondStartProposal(
    circleId: string,
    decision: StartDecision,
    round: number,
  ): Promise<void> {
    const action = decision === 'accepted' ? 'accept' : 'withdraw';
    await this.http.post(`/me/circles/${circleId}/start-proposal/${action}`, { body: { round } });
  }
}
