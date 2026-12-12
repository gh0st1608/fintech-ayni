import { AppError } from '@/domain/shared/errors/AppError';
import { FetchHttpClient } from '@/infrastructure/http/FetchHttpClient';

import { CircleInvitationsApiRepository } from './CircleInvitationsApiRepository';
import { InMemoryCircleInvitationsRepository } from './InMemoryCircleInvitationsRepository';

/** Una invitación tal como la manda el servidor (docs/api/circles.md, COPAYNI-161). */
const INVITATION = {
  id: 'inv-1',
  code: 'A3K9MXPQ',
  label: 'Hermano',
  status: 'pending',
  createdAt: '2026-12-12T15:00:00.000Z',
  expiresOn: '2027-02-01',
  link: 'ayni://junta?code=A3K9MXPQ',
};

function setup(response: { status?: number; body?: unknown } = {}) {
  const fetchImpl = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
  fetchImpl.mockResolvedValue(
    new Response(response.body === undefined ? null : JSON.stringify(response.body), {
      status: response.status ?? 200,
      headers: response.body === undefined ? {} : { 'Content-Type': 'application/json' },
    }),
  );
  const http = new FetchHttpClient({
    baseUrl: 'https://api.test/v1',
    timeoutMs: 1000,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { fetchImpl, repository: new CircleInvitationsApiRepository(http) };
}

describe('CircleInvitationsApiRepository (COPAYNI-161)', () => {
  it('emite la invitación con el nombre y devuelve los turnos libres', async () => {
    const { fetchImpl, repository } = setup({
      status: 201,
      body: { success: true, data: { ...INVITATION, freeTurns: 4, pending: 1 } },
    });

    const issued = await repository.issue('c-1', 'Hermano');

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.test/v1/circles/c-1/invitations');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ label: 'Hermano' });
    expect(issued).toEqual({
      invitation: {
        id: 'inv-1',
        code: 'A3K9MXPQ',
        label: 'Hermano',
        status: 'pending',
        createdAt: new Date('2026-12-12T15:00:00.000Z'),
        expiresOn: '2027-02-01',
        // El enlace llega hecho: su base es un parámetro de negocio y la app no lo compone.
        link: 'ayni://junta?code=A3K9MXPQ',
      },
      freeTurns: 4,
      pending: 1,
    });
  });

  it('lista las invitaciones de la junta con sus recuentos', async () => {
    const { fetchImpl, repository } = setup({
      body: {
        success: true,
        data: {
          invitations: [INVITATION, { ...INVITATION, id: 'inv-2', status: 'accepted' }],
          freeTurns: 3,
          pending: 1,
        },
      },
    });

    const listed = await repository.listOf('c-1');

    expect(fetchImpl.mock.calls[0]![0]).toBe('https://api.test/v1/circles/c-1/invitations');
    expect(listed.freeTurns).toBe(3);
    expect(listed.pending).toBe(1);
    expect(listed.invitations.map((one) => one.status)).toEqual(['pending', 'accepted']);
    expect(listed.invitations[0]!.createdAt).toBeInstanceOf(Date);
  });

  it('anula la invitación por su identificador', async () => {
    const { fetchImpl, repository } = setup({ status: 204 });

    await repository.revoke('c-1', 'inv-1');

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.test/v1/circles/c-1/invitations/inv-1');
    expect(init?.method).toBe('DELETE');
  });

  it('un estado desconocido no se cuela en el modelo', async () => {
    const { repository } = setup({
      body: {
        success: true,
        data: { invitations: [{ ...INVITATION, status: 'cancelada' }], freeTurns: 1, pending: 0 },
      },
    });

    await expect(repository.listOf('c-1')).rejects.toThrow(AppError);
  });
});

describe('InMemoryCircleInvitationsRepository (COPAYNI-161)', () => {
  const repository = () =>
    new InMemoryCircleInvitationsRepository({ latencyMs: 0, currency: 'PEN' });

  it('empieza vacía, con los turnos libres de la junta', async () => {
    // Seis turnos y uno tomado —el de quien la abrió—: quedan cinco.
    const listed = await repository().listOf('c-1');
    expect(listed).toEqual({ invitations: [], freeTurns: 5, pending: 0 });
  });

  it('genera un código dictable y pone la más reciente primero', async () => {
    const invitations = repository();
    const first = await invitations.issue('c-1', 'Hermano');
    const second = await invitations.issue('c-1', 'Tía Rosa');

    // Ocho caracteres del alfabeto sin 0, O, 1, I ni L: se puede dictar por teléfono.
    expect(first.invitation.code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(second.invitation.code).not.toBe(first.invitation.code);
    expect(second.pending).toBe(2);
    const listed = await invitations.listOf('c-1');
    expect(listed.invitations.map((one) => one.label)).toEqual(['Tía Rosa', 'Hermano']);
    // Dos invitaciones vivas y cinco turnos libres: todavía no sobra ninguna.
    expect(listed.freeTurns).toBe(5);
  });

  it('las invitaciones no se mezclan entre juntas', async () => {
    const invitations = repository();
    await invitations.issue('c-1', 'Hermano');

    expect((await invitations.listOf('c-2')).invitations).toEqual([]);
  });

  it('anular dos veces falla con el motivo que la pantalla distingue', async () => {
    const invitations = repository();
    const { invitation } = await invitations.issue('c-1', 'Hermano');

    await invitations.revoke('c-1', invitation.id);
    expect((await invitations.listOf('c-1')).invitations[0]!.status).toBe('revoked');
    // Anular ya no cuenta como viva: el recuento de pendientes baja.
    expect((await invitations.listOf('c-1')).pending).toBe(0);

    await expect(invitations.revoke('c-1', invitation.id)).rejects.toMatchObject({
      code: 'INVITATION_NOT_USABLE',
      fieldErrors: { reason: 'revoked' },
    });
  });

  it('anular una que no existe da «no encontrada»', async () => {
    await expect(repository().revoke('c-1', 'inv-nope')).rejects.toMatchObject({
      code: 'INVITATION_NOT_FOUND',
    });
  });
});

/** La junta de una invitación, en la misma forma que `GET /circles/slots`. */
const CIRCLE = {
  circleId: 'c-1',
  payout: { amount: 300000, currency: 'PEN' },
  months: 6,
  turns: 6,
  baseInstallment: { amount: 50000, currency: 'PEN' },
  cadence: 'monthly',
  unit: 'Mes',
  startsOnDate: '2027-06-01',
  endsOnDate: '2027-11-01',
  durationDays: 180,
  slots: [
    {
      position: 6,
      payoutPeriod: '2027-11',
      payoutOn: '2027-11-01',
      type: 'highest_return',
      fee: { amount: 0, currency: 'PEN' },
      discount: { amount: 15000, currency: 'PEN' },
      available: true,
      notAllowedReason: null,
    },
  ],
};

describe('CircleInvitationsApiRepository, el lado de quien la recibió (COPAYNI-162)', () => {
  it('mira la invitación por su código y lee las condiciones de la junta', async () => {
    const { fetchImpl, repository } = setup({
      body: { success: true, data: { state: 'open', memberOfCircleId: null, circle: CIRCLE } },
    });

    const preview = await repository.preview('A3K9MXPQ');

    const [url, init] = fetchImpl.mock.calls[0]!;
    // El código es la única llave: no viaja ningún identificador de junta.
    expect(url).toBe('https://api.test/v1/invitations/A3K9MXPQ');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(preview.state).toBe('open');
    expect(preview.circle?.payout.amount).toBe(300_000);
    expect(preview.circle?.baseInstallment.amount).toBe(50_000);
    expect(preview.circle?.slots[0]!.position).toBe(6);
    expect(preview.circle?.slots[0]!.payoutOn).toBe('2027-11-01');
  });

  it('traduce los estados del servidor y no trae condiciones cuando no hay nada que decidir', async () => {
    const { repository } = setup({
      body: { success: true, data: { state: 'already_used', circle: null } },
    });

    const preview = await repository.preview('A3K9MXPQ');

    expect(preview).toEqual({
      code: 'A3K9MXPQ',
      state: 'alreadyUsed',
      memberOfCircleId: null,
      circle: null,
    });
  });

  it('a quien ya está dentro le dice en qué junta está', async () => {
    const { repository } = setup({
      body: {
        success: true,
        data: { state: 'already_member', memberOfCircleId: 'c-1', circle: null },
      },
    });

    expect(await repository.preview('A3K9MXPQ')).toMatchObject({
      state: 'alreadyMember',
      memberOfCircleId: 'c-1',
    });
  });

  it('un estado que la app no conoce no se dibuja como otro: falla al leerlo', async () => {
    const { repository } = setup({
      body: { success: true, data: { state: 'quien_sabe', circle: null } },
    });

    await expect(repository.preview('A3K9MXPQ')).rejects.toThrow();
  });

  it('acepta con el turno, los términos y la clave de idempotencia, y nada más', async () => {
    const { fetchImpl, repository } = setup({
      status: 201,
      body: {
        success: true,
        data: {
          circleId: 'c-1',
          startsOn: '2027-06',
          payout: { amount: 300000, currency: 'PEN' },
          months: 6,
          position: 6,
          payoutPeriod: '2027-11',
          type: 'highest_return',
          installments: [{ amount: 50000, currency: 'PEN' }],
          netPayout: { amount: 300000, currency: 'PEN' },
          created: true,
        },
      },
    });

    const joined = await repository.accept(
      'A3K9MXPQ',
      { position: 6, termsVersion: '2026-11' },
      'idem-1',
    );

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.test/v1/invitations/A3K9MXPQ/accept');
    expect(init?.method).toBe('POST');
    // Las condiciones de la junta no se mandan: son las suyas, y mandar otras sería entrar a otra.
    expect(JSON.parse(init?.body as string)).toEqual({ position: 6, termsVersion: '2026-11' });
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('idem-1');
    expect(joined.circleId).toBe('c-1');
    expect(joined.position).toBe(6);
    expect(joined.created).toBe(true);
  });

  it('rechaza sin cuerpo y sin esperar nada de vuelta', async () => {
    const { fetchImpl, repository } = setup({ status: 204 });

    await repository.decline('A3K9MXPQ');

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.test/v1/invitations/A3K9MXPQ/decline');
    expect(init?.method).toBe('POST');
  });
});

describe('InMemoryCircleInvitationsRepository, el lado de quien la recibió (COPAYNI-162)', () => {
  const repository = () =>
    new InMemoryCircleInvitationsRepository({ latencyMs: 0, currency: 'PEN' });

  it('cada estado de la maqueta 4b tiene su código sembrado, y solo el abierto trae condiciones', async () => {
    const invitations = repository();

    const states = await Promise.all(
      (
        [
          'AYNA2345',
          'AYNA2346',
          'AYNA2347',
          'AYNA2348',
          'AYNA2349',
          'AYNA2352',
          'AYNA2353',
          'AYNA2354',
        ] as const
      ).map((code) => invitations.preview(code)),
    );

    expect(states.map((one) => one.state)).toEqual([
      'open',
      'revoked',
      'expired',
      'declined',
      'alreadyUsed',
      'full',
      'alreadyStarted',
      'alreadyMember',
    ]);
    expect(states[0]!.circle).not.toBeNull();
    expect(states.slice(1).every((one) => one.circle === null)).toBe(true);
  });

  it('una invitación emitida se puede abrir con su código, y mirarla no la consume', async () => {
    const invitations = repository();
    const { invitation } = await invitations.issue('c-1', 'Hermano');

    expect((await invitations.preview(invitation.code)).state).toBe('open');
    expect((await invitations.preview(invitation.code)).state).toBe('open');
  });

  it('entrar la consume y aparece aceptada en la lista de quien invitó', async () => {
    const invitations = repository();
    const { invitation } = await invitations.issue('c-1', 'Hermano');

    const joined = await invitations.accept(
      invitation.code,
      { position: 2, termsVersion: '2026-11' },
      'idem-1',
    );

    expect(joined.position).toBe(2);
    expect((await invitations.preview(invitation.code)).state).toBe('alreadyMember');
    expect((await invitations.listOf('c-1')).invitations[0]!.status).toBe('accepted');
    // Y el reintento con la misma clave no crea otra membresía.
    const retry = await invitations.accept(
      invitation.code,
      { position: 2, termsVersion: '2026-11' },
      'idem-1',
    );
    expect(retry.created).toBe(false);
  });

  it('rechazar deja de servir y quien invitó lo ve, sin guardar quién rechazó', async () => {
    const invitations = repository();
    const { invitation } = await invitations.issue('c-1', 'Hermano');

    await invitations.decline(invitation.code);

    const listed = (await invitations.listOf('c-1')).invitations[0]!;
    expect(listed.status).toBe('declined');
    expect(JSON.stringify(listed)).not.toContain('declinedBy');
    await expect(invitations.decline(invitation.code)).rejects.toMatchObject({
      code: 'INVITATION_NOT_USABLE',
      fieldErrors: { reason: 'declined' },
    });
  });

  it('una anulada no se acepta, y dice cuál de las cosas pasó', async () => {
    const invitations = repository();

    await expect(
      invitations.accept('AYNA2346', { position: 2, termsVersion: '2026-11' }, 'idem-1'),
    ).rejects.toMatchObject({ code: 'INVITATION_NOT_USABLE', fieldErrors: { reason: 'revoked' } });
  });

  it('con la junta llena no se entra ni se crea ninguna otra', async () => {
    const invitations = repository();

    await expect(
      invitations.accept('AYNA2352', { position: 2, termsVersion: '2026-11' }, 'idem-1'),
    ).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
  });

  it('un código que no existe da «no encontrada» por los tres caminos', async () => {
    const invitations = repository();

    await expect(invitations.preview('ZZZZ2345')).rejects.toMatchObject({
      code: 'INVITATION_NOT_FOUND',
    });
    await expect(
      invitations.accept('ZZZZ2345', { position: 2, termsVersion: '2026-11' }, 'idem-1'),
    ).rejects.toMatchObject({ code: 'INVITATION_NOT_FOUND' });
    await expect(invitations.decline('ZZZZ2345')).rejects.toMatchObject({
      code: 'INVITATION_NOT_FOUND',
    });
  });
});
