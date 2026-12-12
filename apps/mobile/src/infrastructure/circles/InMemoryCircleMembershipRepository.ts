import type { JoinCircleRequest, JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { MyCircle, MyCirclesPage, MyCircleStatus } from '@/domain/circles/MyCircle';
import type { MyCircleDetail } from '@/domain/circles/MyCircleDetail';
import type { CircleMembershipRepositoryPort } from '@/domain/circles/ports/CircleMembershipRepositoryPort';
import type { StartDecision, StartProposal } from '@/domain/circles/StartProposal';
import { AppError, type AppErrorKind } from '@/domain/shared/errors/AppError';
import { Money } from '@/domain/shared/value-objects/Money';
import { simulateLatency } from '@/infrastructure/fake/simulateLatency';

/** Rechazos del backend que el adaptador falso puede simular, con el tipo que da el cliente HTTP (422 y 409). */
const REJECTIONS = {
  NATIONAL_ID_REQUIRED: 'validation',
  MONTHLY_LIMIT_EXCEEDED: 'validation',
  PAYOUT_METHOD_REQUIRED: 'validation',
  PAYOUT_METHOD_LIMIT_EXCEEDED: 'validation',
  SLOT_TAKEN: 'conflict',
  CIRCLE_ALREADY_STARTED: 'conflict',
  VACANCY_CLOSED: 'conflict',
  SLOT_NOT_ALLOWED: 'validation',
  MEMBER_BLOCKED: 'conflict',
} as const satisfies Record<string, AppErrorKind>;

export type JoinRejection = keyof typeof REJECTIONS;

export interface InMemoryCircleMembershipOptions {
  latencyMs?: number;
  /** Rechaza la próxima unión con ese código (p. ej. para probar la redirección a KYC). */
  rejectWith?: JoinRejection;
  /** Primer mes de un círculo nuevo (YYYY-MM); por defecto, el mes siguiente al actual. */
  startsOn?: string;
  /** Mis círculos ya existentes (p. ej. finalizados), además de los que se unan. */
  circles?: MyCircle[];
  /** Mes actual (YYYY-MM) para separar activos de finalizados; por defecto, el del dispositivo. */
  currentPeriod?: string;
  /** Propuestas de círculos incompletos pendientes (COPAYNI-62). */
  startProposals?: StartProposal[];
  /** Círculos por página de mis círculos; por defecto 20, como el backend. */
  pageSize?: number;
  /**
   * Juntas que el falso presenta como privadas y abiertas por el usuario (COPAYNI-161).
   *
   * Así se pueden ver las invitaciones en dev sobre una junta sembrada. Las que se abren por el
   * flujo no la necesitan: el falso recuerda lo que se le pidió al unirse.
   */
  privateCircleIds?: readonly string[];
}

function nextMonth(): string {
  return addMonths(thisMonth(), 1);
}

function thisMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthsBetween(from: string, to: string): number {
  const index = (period: string) => {
    const [year, month] = period.split('-').map(Number);
    return year! * 12 + (month! - 1);
  };
  return index(to) - index(from);
}

function addMonths(period: string, months: number): string {
  const [year, month] = period.split('-').map(Number);
  const index = year! * 12 + (month! - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/**
 * Membresías falsas (contract-first). Unirse tiene la idempotencia del backend: la misma clave
 * devuelve la misma unión con `created: false`. Las cuotas son la cuota base, sin fees ni Admin
 * Fees. Lo que se une aparece en mis círculos, de la unión más reciente a la más antigua.
 */
export class InMemoryCircleMembershipRepository implements CircleMembershipRepositoryPort {
  private readonly latencyMs: number;
  private readonly joins = new Map<string, JoinedCircle>();
  private rejection: JoinRejection | undefined;
  private readonly mine: MyCircle[];
  /** Las juntas que este falso tiene por privadas y abiertas por el usuario (COPAYNI-161). */
  private readonly privateCircles = new Set<string>();
  readonly startProposals: StartProposal[];

  constructor(private readonly options: InMemoryCircleMembershipOptions = {}) {
    this.latencyMs = options.latencyMs ?? 400;
    this.rejection = options.rejectWith;
    this.mine = [...(options.circles ?? [])];
    this.startProposals = [...(options.startProposals ?? [])];
    for (const circleId of options.privateCircleIds ?? []) this.privateCircles.add(circleId);
  }

  /**
   * Detalle de uno de mis círculos: los demás turnos tienen nombres de ejemplo, los anteriores al
   * mes actual ya cobraron y no hay cuota pendiente.
   */
  async getMine(circleId: string, signal?: AbortSignal): Promise<MyCircleDetail> {
    await simulateLatency(this.latencyMs, signal);
    const circle = this.mine.find((item) => item.circleId === circleId && !item.expelled);
    if (!circle) {
      throw new AppError('not_found', 'Circle not found', { code: 'CIRCLE_NOT_FOUND' });
    }
    const current = this.options.currentPeriod ?? thisMonth();
    const started = circle.startsOn <= current;
    const finished = circle.endsOn < current;
    const currentPeriod = started && !finished ? current : null;
    const names = ['María R.', 'Luis T.', 'Carla M.', 'Jorge P.', 'Rosa V.', 'Diego S.'];
    return {
      circleId,
      state: finished ? 'finished' : started ? 'contributing' : 'collecting',
      payout: circle.payout,
      // El falso de desarrollo solo arma juntas mensuales, que es lo que hoy se puede crear
      // (CIRCLE_CADENCES_ENABLED, COPAYNI-121): un turno por mes, el día 1.
      turnCount: circle.months,
      cadence: 'monthly',
      startsOn: circle.startsOn,
      startsOnDate: `${circle.startsOn}-01`,
      endsOn: circle.endsOn,
      endsOnDate: `${circle.endsOn}-01`,
      currentPeriod,
      currentTurn: currentPeriod ? monthsBetween(circle.startsOn, currentPeriod) + 1 : null,
      position: circle.position,
      payoutPeriod: circle.payoutPeriod,
      type: circle.type,
      installments: circle.installments,
      netPayout: circle.netPayout,
      retention: Money.of(0, circle.payout.currency),
      nextDue: null,
      /*
       * El falso solo sabe de privadas las que se abrieron por su propio flujo o las sembradas:
       * en los dos casos las abrió esta persona, que es justo lo que hace visible el camino de
       * las invitaciones en dev.
       */
      visibility: this.privateCircles.has(circleId) ? 'private' : 'public',
      originatedByMe: this.privateCircles.has(circleId),
      turns: Array.from({ length: circle.months }, (_, index) => {
        const period = addMonths(circle.startsOn, index);
        const isMe = index + 1 === circle.position;
        return {
          position: index + 1,
          turn: index + 1,
          period,
          payoutOn: `${period}-01`,
          memberName: isMe ? 'Tú' : (names[index % names.length] ?? null),
          isMe,
          status: period < current ? 'paid' : period === current ? 'current' : 'upcoming',
        };
      }),
    };
  }

  async listStartProposals(signal?: AbortSignal): Promise<StartProposal[]> {
    await simulateLatency(this.latencyMs, signal);
    return this.startProposals.map((proposal) => ({ ...proposal }));
  }

  async respondStartProposal(
    circleId: string,
    decision: StartDecision,
    round: number,
  ): Promise<void> {
    await simulateLatency(this.latencyMs);
    const proposal = this.startProposals.find((item) => item.circleId === circleId);
    if (!proposal) {
      throw new AppError('not_found', 'No proposal', { code: 'START_PROPOSAL_NOT_FOUND' });
    }
    if (proposal.round !== round) {
      throw new AppError('conflict', 'Proposal changed', { code: 'START_PROPOSAL_CHANGED' });
    }
    proposal.decision = decision;
  }

  async listMine(
    status: MyCircleStatus,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<MyCirclesPage> {
    await simulateLatency(this.latencyMs, signal);
    const current = this.options.currentPeriod ?? thisMonth();
    // Los períodos YYYY-MM se comparan como texto.
    const matching = this.mine.filter(
      ({ endsOn, expelled }) => (endsOn < current || expelled ? 'finished' : 'active') === status,
    );
    const offset = cursor === null ? 0 : Number(cursor);
    const size = this.options.pageSize ?? 20;
    const next = offset + size;
    return {
      items: matching.slice(offset, next).map((circle) => ({ ...circle, status })),
      nextCursor: next < matching.length ? String(next) : null,
    };
  }

  async join(request: JoinCircleRequest, idempotencyKey: string): Promise<JoinedCircle> {
    await simulateLatency(this.latencyMs);
    const previous = this.joins.get(idempotencyKey);
    if (previous) return { ...previous, created: false };
    if (this.rejection) {
      const code = this.rejection;
      this.rejection = undefined;
      // Como el backend: lo vencido (una cuota base) más 3 % de cargo por mora, en unidades menores.
      const installment = Math.round(request.payout.amount / request.months);
      let fieldErrors: Record<string, string> | undefined;
      if (code === 'MEMBER_BLOCKED') {
        fieldErrors = {
          amountDue: String(installment + Math.round(installment * 0.03)),
          currency: request.payout.currency,
        };
      }
      if (code === 'MONTHLY_LIMIT_EXCEEDED') {
        // El backend dice qué mes se pasa y en cuánto (COPAYNI-110).
        fieldErrors = {
          month: this.options.startsOn ?? nextMonth(),
          total: String(installment),
          excess: String(Math.round(installment / 2)),
          currency: request.payout.currency,
        };
      }
      throw new AppError(REJECTIONS[code], `Join rejected: ${code}`, { code, fieldErrors });
    }

    const { payout, months, position } = request;
    const startsOn = this.options.startsOn ?? nextMonth();
    const installment = Money.of(payout.amount / months, payout.currency);
    const joined: JoinedCircle = {
      circleId: request.circleId ?? `fake-circle-${this.joins.size + 1}`,
      startsOn,
      payout,
      months,
      position,
      payoutPeriod: addMonths(startsOn, position - 1),
      type: 'lowestFees',
      installments: Array.from({ length: months }, () => installment),
      netPayout: payout,
      catchUp: Money.of(0, payout.currency),
      retention: Money.of(0, payout.currency),
      created: true,
    };
    if (request.visibility === 'private') this.privateCircles.add(joined.circleId);
    this.joins.set(idempotencyKey, joined);
    this.mine.unshift({
      ...joined,
      status: 'active',
      endsOn: addMonths(startsOn, months - 1),
      adminFee: Money.of(0, payout.currency),
      joinedAt: new Date(),
      expelled: false,
    });
    return joined;
  }

  /** Simula un rechazo del backend en la próxima unión. */
  rejectNextWith(code: JoinRejection): void {
    this.rejection = code;
  }

  get joinCount(): number {
    return this.joins.size;
  }
}
