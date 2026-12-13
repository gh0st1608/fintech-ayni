import { Money } from '@/domain/shared/value-objects/Money';
import { FetchHttpClient } from '@/infrastructure/http/FetchHttpClient';
import { myCircle } from '@test/fakes/myCircles';

import { CircleMembershipApiRepository } from './CircleMembershipApiRepository';
import { InMemoryCircleMembershipRepository } from './InMemoryCircleMembershipRepository';

const money = (amount: number, currency = 'PEN') => ({ amount, currency });
const pen = (major: number) => Money.fromMajor(major, 'PEN');
const REQUEST = {
  circleId: null,
  payout: pen(30_000),
  months: 10,
  position: 3,
  termsVersion: '2026-11',
};

const JOINED = {
  circleId: '6f1c2b0e-0000-4000-8000-000000000001',
  startsOn: '2026-11',
  payout: money(3_000_000),
  months: 10,
  position: 3,
  payoutPeriod: '2027-01',
  type: 'lowest_fees',
  installments: Array.from({ length: 10 }, () => money(336_000)),
  netPayout: money(3_000_000),
  created: true,
};

function setup(response: { status?: number; body: unknown }) {
  const fetchImpl = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
  fetchImpl.mockResolvedValue(
    new Response(JSON.stringify(response.body), {
      status: response.status ?? 201,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  const http = new FetchHttpClient({
    baseUrl: 'https://api.test/v1',
    timeoutMs: 1000,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { fetchImpl, repository: new CircleMembershipApiRepository(http) };
}

describe('CircleMembershipApiRepository', () => {
  it('envía el pedido con la Idempotency-Key y mapea la unión', async () => {
    const { fetchImpl, repository } = setup({ body: { success: true, data: JOINED } });
    const joined = await repository.join(REQUEST, 'clave-0000000001');

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.test/v1/circles/join');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Idempotency-Key']).toBe('clave-0000000001');
    expect(JSON.parse(init?.body as string)).toEqual({
      circleId: null,
      payoutAmount: 3_000_000,
      currency: 'PEN',
      months: 10,
      position: 3,
      termsVersion: '2026-11',
    });
    expect(joined).toMatchObject({ circleId: JOINED.circleId, type: 'lowestFees', created: true });
    expect(joined.installments[0]?.toMajor()).toBe(3_360);
    expect(joined.netPayout.equals(pen(30_000))).toBe(true);
  });

  it.each([
    [{ ...JOINED, type: 'vip' }],
    [{ ...JOINED, payoutPeriod: 'enero' }],
    [{ ...JOINED, installments: [] }],
    [{ ...JOINED, created: undefined }],
  ])('rechaza una respuesta que no cumple el contrato', async (data) => {
    const { repository } = setup({ body: { success: true, data } });
    await expect(repository.join(REQUEST, 'k')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('conserva el código del rechazo del backend', async () => {
    const { repository } = setup({
      status: 422,
      body: {
        success: false,
        error: { code: 'NATIONAL_ID_REQUIRED', message: 'no' },
        traceId: 't',
      },
    });
    await expect(repository.join(REQUEST, 'k')).rejects.toMatchObject({
      kind: 'validation',
      code: 'NATIONAL_ID_REQUIRED',
    });
  });
});

describe('InMemoryCircleMembershipRepository', () => {
  it('abre un círculo nuevo y repite la unión con la misma clave', async () => {
    const repository = new InMemoryCircleMembershipRepository({
      latencyMs: 0,
      startsOn: '2026-11',
    });
    const joined = await repository.join(REQUEST, 'k');
    expect(joined).toMatchObject({ payoutPeriod: '2027-01', created: true });
    expect(joined.installments.every((installment) => installment.equals(pen(3_000)))).toBe(true);

    await expect(repository.join(REQUEST, 'k')).resolves.toMatchObject({
      circleId: joined.circleId,
      created: false,
    });
    expect(repository.joinCount).toBe(1);
  });

  it('se une al círculo ofrecido', async () => {
    const repository = new InMemoryCircleMembershipRepository({ latencyMs: 0 });
    await expect(repository.join({ ...REQUEST, circleId: 'c-1' }, 'k')).resolves.toMatchObject({
      circleId: 'c-1',
    });
  });

  it('simula un rechazo una sola vez', async () => {
    const repository = new InMemoryCircleMembershipRepository({
      latencyMs: 0,
      rejectWith: 'PAYOUT_METHOD_REQUIRED',
    });
    await expect(repository.join(REQUEST, 'k')).rejects.toMatchObject({
      kind: 'validation',
      code: 'PAYOUT_METHOD_REQUIRED',
    });
    repository.rejectNextWith('SLOT_TAKEN');
    await expect(repository.join(REQUEST, 'k')).rejects.toMatchObject({ kind: 'conflict' });
    await expect(repository.join(REQUEST, 'k')).resolves.toMatchObject({ created: true });
  });
});

const MY_CIRCLES = {
  items: [
    {
      circleId: 'c-1',
      status: 'active',
      payout: money(3_000_000),
      months: 6,
      startsOn: '2026-11',
      endsOn: '2027-04',
      position: 3,
      payoutPeriod: '2027-01',
      type: 'lowest_fees',
      installments: Array.from({ length: 6 }, () => money(560_000)),
      adminFee: money(360_000),
      netPayout: money(3_000_000),
      joinedAt: '2026-10-28T23:10:00.000Z',
      expelled: false,
    },
  ],
  nextCursor: 'cursor-2',
};

describe('CircleMembershipApiRepository.listMine', () => {
  it('pide la página del estado y mapea montos, tipo y fecha de unión', async () => {
    const { fetchImpl, repository } = setup({
      status: 200,
      body: { success: true, data: MY_CIRCLES },
    });
    const page = await repository.listMine('active', null);

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://api.test/v1/me/circles?status=active');
    expect(page.nextCursor).toBe('cursor-2');
    expect(page.items[0]).toMatchObject({ circleId: 'c-1', type: 'lowestFees', endsOn: '2027-04' });
    expect(page.items[0]?.adminFee.toMajor()).toBe(3_600);
    expect(page.items[0]?.joinedAt.toISOString()).toBe('2026-10-28T23:10:00.000Z');
    expect(page.items[0]?.expelled).toBe(false);
  });

  it('envía el cursor de la página siguiente', async () => {
    const { fetchImpl, repository } = setup({
      status: 200,
      body: { success: true, data: { items: [], nextCursor: null } },
    });
    await expect(repository.listMine('finished', 'cursor-2')).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://api.test/v1/me/circles?status=finished&cursor=cursor-2',
    );
  });

  it.each([
    [{ ...MY_CIRCLES, nextCursor: undefined }],
    [{ ...MY_CIRCLES, items: [{ ...MY_CIRCLES.items[0], status: 'paused' }] }],
    [{ ...MY_CIRCLES, items: [{ ...MY_CIRCLES.items[0], joinedAt: 'ayer' }] }],
    [{ ...MY_CIRCLES, items: [{ ...MY_CIRCLES.items[0], expelled: undefined }] }],
  ])('rechaza una respuesta que no cumple el contrato', async (data) => {
    const { repository } = setup({ status: 200, body: { success: true, data } });
    await expect(repository.listMine('active', null)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
});

describe('InMemoryCircleMembershipRepository.listMine', () => {
  it('separa activos de finalizados y pagina, con lo unido primero', async () => {
    const repository = new InMemoryCircleMembershipRepository({
      latencyMs: 0,
      startsOn: '2026-11',
      currentPeriod: '2026-10',
      pageSize: 2,
      circles: [
        myCircle({ circleId: 'viejo', startsOn: '2026-01', endsOn: '2026-06' }),
        myCircle({ circleId: 'en-curso', startsOn: '2026-08', endsOn: '2027-01' }),
        myCircle({ circleId: 'por-empezar' }),
      ],
    });
    const joined = await repository.join(REQUEST, 'k');

    const first = await repository.listMine('active', null);
    expect(first.items.map(({ circleId }) => circleId)).toEqual([joined.circleId, 'en-curso']);
    expect(first.items[0]).toMatchObject({ endsOn: '2027-08', status: 'active' });
    const second = await repository.listMine('active', first.nextCursor);
    expect(second).toMatchObject({ items: [{ circleId: 'por-empezar' }], nextCursor: null });

    const finished = await repository.listMine('finished', null);
    expect(finished.items).toEqual([
      expect.objectContaining({ circleId: 'viejo', status: 'finished' }),
    ]);
  });
});

/**
 * El detalle tal como lo manda el servidor, sin `visibility` ni `originatedByMe`: los dos son
 * opcionales a propósito (COPAYNI-161), y así una prueba comprueba a qué caen cuando faltan.
 */
const detailBody = () => ({
  circleId: 'c 1',
  state: 'contributing',
  payout: money(3_000_000),
  // El alias `months` sigue llegando y no se lee: la app habla de turnos (COPAYNI-117).
  months: 2,
  turnCount: 2,
  cadence: 'weekly',
  startsOn: '2026-11',
  startsOnDate: '2026-11-04',
  endsOn: '2026-11',
  endsOnDate: '2026-11-11',
  currentPeriod: '2026-11',
  currentTurn: 2,
  position: 2,
  payoutPeriod: '2026-12',
  type: 'highest_return',
  installments: [money(1_500_000), money(1_400_000)],
  netPayout: money(3_000_000),
  retention: money(0),
  nextDue: {
    installmentId: 'i-1',
    period: '2026-12',
    dueOn: '2026-12-05',
    amount: money(1_400_000),
    status: 'overdue',
  },
  turns: [
    {
      position: 1,
      turn: 1,
      period: '2026-11',
      payoutOn: '2026-11-04',
      memberName: 'María R.',
      isMe: false,
      status: 'paid',
    },
    {
      position: 2,
      turn: 2,
      period: '2026-11',
      payoutOn: '2026-11-11',
      memberName: 'Ana P.',
      isMe: true,
      status: 'current',
    },
  ],
});

describe('CircleMembershipApiRepository.getMine (COPAYNI-88)', () => {
  it('pide el detalle del círculo y mapea montos, tipo, cuota pendiente y turnos', async () => {
    const { fetchImpl, repository } = setup({
      status: 200,
      body: { success: true, data: detailBody() },
    });
    const detail = await repository.getMine('c 1');
    expect(fetchImpl.mock.calls[0]![0]).toBe('https://api.test/v1/me/circles/c%201');
    expect(detail).toMatchObject({
      type: 'highestReturn',
      payout: pen(30_000),
      turnCount: 2,
      cadence: 'weekly',
      currentTurn: 2,
      startsOnDate: '2026-11-04',
      endsOnDate: '2026-11-11',
      installments: [pen(15_000), pen(14_000)],
      nextDue: { installmentId: 'i-1', amount: pen(14_000), status: 'overdue' },
      // Los dos turnos caen en noviembre y cada uno trae su día: el mes no los distingue.
      turns: [
        { turn: 1, payoutOn: '2026-11-04', memberName: 'María R.', status: 'paid' },
        { turn: 2, payoutOn: '2026-11-11', isMe: true, status: 'current' },
      ],
    });
    // El alias que manda el servidor no entra en el modelo de la app.
    expect(detail).not.toHaveProperty('months');
    expect(detail).not.toHaveProperty('currentMonth');
  });

  it('sin visibilidad ni autoría en la respuesta, la junta es pública y no la abrí (COPAYNI-161)', async () => {
    const { repository } = setup({ status: 200, body: { success: true, data: detailBody() } });
    const detail = await repository.getMine('c-1');
    expect(detail.visibility).toBe('public');
    expect(detail.originatedByMe).toBe(false);
  });

  it('mapea la junta privada que abrí yo (COPAYNI-161)', async () => {
    const { repository } = setup({
      status: 200,
      body: {
        success: true,
        data: { ...detailBody(), visibility: 'private', originatedByMe: true },
      },
    });
    const detail = await repository.getMine('c-1');
    expect(detail.visibility).toBe('private');
    expect(detail.originatedByMe).toBe(true);
  });
});
