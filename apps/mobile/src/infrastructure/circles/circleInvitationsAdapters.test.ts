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
  const repository = () => new InMemoryCircleInvitationsRepository({ latencyMs: 0 });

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
