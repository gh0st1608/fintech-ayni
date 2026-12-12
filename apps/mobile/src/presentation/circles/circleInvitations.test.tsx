import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AppError } from '@/domain/shared/errors/AppError';
import { InMemoryCircleInvitationsRepository } from '@/infrastructure/circles/InMemoryCircleInvitationsRepository';
import { InMemoryCircleMembershipRepository } from '@/infrastructure/circles/InMemoryCircleMembershipRepository';
import { createTestContainer } from '@test/fakes/createTestContainer';
import { myCircle } from '@test/fakes/myCircles';
import { renderWithProviders } from '@test/renderWithProviders';

import { CircleInvitationsScreen } from './screens/CircleInvitationsScreen';

/**
 * «Invitaciones de la junta» y la hoja de invitar (D17, maquetas 3b y 3c; COPAYNI-161).
 *
 * La junta del falso tiene 6 turnos y uno tomado —el de quien la abrió—, así que quedan 5 libres.
 * `privateCircleIds` la marca como privada y abierta por mí, que es lo que da acceso a esta
 * pantalla; la puerta de verdad la pone el backend.
 */
function setup(options: { turns?: number; taken?: number; private?: boolean } = {}) {
  const circleMembership = new InMemoryCircleMembershipRepository({
    latencyMs: 0,
    circles: [myCircle()],
    currentPeriod: '2026-10',
    privateCircleIds: options.private === false ? [] : ['c-1'],
  });
  const circleInvitations = new InMemoryCircleInvitationsRepository({
    latencyMs: 0,
    currency: 'PEN',
    turns: options.turns ?? 6,
    taken: options.taken ?? 1,
  });
  return { circleMembership, circleInvitations };
}

async function renderInvitations(adapters = setup()) {
  const container = createTestContainer(adapters);
  await renderWithProviders(<CircleInvitationsScreen circleId="c-1" />, container);
  return { ...adapters, ...container };
}

/** Invita a alguien desde la hoja y espera a que la invitación exista. */
async function invite(name: string) {
  await fireEvent.press(await screen.findByTestId('invitations-invite'));
  await fireEvent.changeText(await screen.findByTestId('invite-label'), name);
  await fireEvent.press(screen.getByTestId('invite-share'));
  return await screen.findByTestId('invite-code');
}

describe('Invitaciones de mi junta privada (D17 3b, COPAYNI-161)', () => {
  it('sin invitaciones dice que no invitó a nadie y cuántos turnos quedan', async () => {
    await renderInvitations();

    expect(await screen.findByTestId('circle-invitations')).toBeTruthy();
    expect(screen.getByText('Todavía no invitaste a nadie')).toBeTruthy();
    // Cinco libres: seis turnos menos el de quien la abrió.
    expect(screen.getByText('Te quedan 5 turnos libres')).toBeTruthy();
    expect(screen.getByText(/La junta empieza cuando se llenen todos/)).toBeTruthy();
    // Ninguno aceptó todavía, y el pozo y la cuota son los de la junta.
    expect(screen.getByText('0 de 6')).toBeTruthy();
    expect(screen.getByTestId('circle-invitations')).toHaveTextContent(/30\.?000/);
    // La junta es privada: no se avisa de lo contrario.
    expect(screen.queryByTestId('invitations-not-private')).toBeNull();
  });

  it('crea la invitación al compartir, no al abrir la hoja', async () => {
    const { adapters, circleInvitations } = await renderInvitations();

    await fireEvent.press(await screen.findByTestId('invitations-invite'));
    expect(await screen.findByTestId('invite-sheet')).toBeTruthy();
    // Abrir la hoja no crea nada: cerrarla sin compartir dejaría una invitación que nadie recibió.
    expect((await circleInvitations.listOf('c-1')).invitations).toHaveLength(0);

    await fireEvent.changeText(screen.getByTestId('invite-label'), 'Hermano');
    await fireEvent.press(screen.getByTestId('invite-share'));

    const code = await screen.findByTestId('invite-code');
    const { invitations } = await circleInvitations.listOf('c-1');
    expect(invitations).toHaveLength(1);
    expect(invitations[0]).toMatchObject({ label: 'Hermano', status: 'pending' });
    // Se comparte el mensaje con las condiciones de la junta y el enlace de la invitación.
    expect(adapters.sharer.messages).toHaveLength(1);
    expect(adapters.sharer.messages[0]).toContain(invitations[0]!.link);
    // Las condiciones que viajan en el mensaje son las de la junta: pozo, turnos y cuota.
    expect(adapters.sharer.messages[0]).toMatch(/30\.?000\sPEN en 6 turnos, cuota de 5600\sPEN/);
    // El código se muestra además del enlace: en una familia se dicta por teléfono.
    expect(code).toHaveTextContent(new RegExp(invitations[0]!.code));
  });

  it('sin un nombre no crea nada y lo pide', async () => {
    const { circleInvitations, adapters } = await renderInvitations();

    await fireEvent.press(await screen.findByTestId('invitations-invite'));
    await fireEvent.press(await screen.findByTestId('invite-share'));

    expect(
      await screen.findByText('Escribe un nombre para reconocer a quién invitas.'),
    ).toBeTruthy();
    expect((await circleInvitations.listOf('c-1')).invitations).toHaveLength(0);
    expect(adapters.sharer.messages).toHaveLength(0);
  });

  it('copia el enlace de la invitación ya emitida', async () => {
    const { adapters, circleInvitations } = await renderInvitations();
    await invite('Tía Rosa');

    await fireEvent.press(screen.getByTestId('invite-copy'));

    const { invitations } = await circleInvitations.listOf('c-1');
    await waitFor(() => expect(adapters.clipboard.text).toBe(invitations[0]!.link));
    expect(await screen.findByText('Enlace copiado')).toBeTruthy();
  });

  it('lista a quién invitó y la anula', async () => {
    const { circleInvitations } = await renderInvitations();
    await invite('Hermano');
    const { invitations } = await circleInvitations.listOf('c-1');
    const id = invitations[0]!.id;

    // La hoja se cierra y la lista ya trae la invitación nueva.
    await fireEvent.press(screen.getByLabelText('Cerrar'));
    const row = await screen.findByTestId(`invitation-${id}`);
    expect(row).toHaveTextContent(/Hermano/);
    expect(row).toHaveTextContent(/Enviada/);

    await fireEvent.press(await screen.findByTestId(`invitation-revoke-${id}`));

    await waitFor(() =>
      expect(screen.getByTestId(`invitation-${id}`)).toHaveTextContent(/Anulada/),
    );
    expect((await circleInvitations.listOf('c-1')).invitations[0]!.status).toBe('revoked');
    // Anular no cierra la puerta: se puede volver a invitar a la misma persona.
    expect(screen.getByTestId(`invitation-resend-${id}`)).toBeTruthy();
  });

  it('distingue «alguien ya entró con ella» de un fallo al anular', async () => {
    const adapters = setup();
    const { circleInvitations } = await renderInvitations(adapters);
    await invite('Hermano');
    const id = (await circleInvitations.listOf('c-1')).invitations[0]!.id;
    await fireEvent.press(screen.getByLabelText('Cerrar'));
    jest.spyOn(circleInvitations, 'revoke').mockRejectedValue(
      new AppError('conflict', 'no longer usable', {
        code: 'INVITATION_NOT_USABLE',
        fieldErrors: { reason: 'already_used' },
      }),
    );

    await fireEvent.press(await screen.findByTestId(`invitation-revoke-${id}`));

    expect(
      await screen.findByText('Alguien entró con esa invitación antes de que la anularas.'),
    ).toBeTruthy();
  });

  it('advierte cuando hay más invitaciones vivas que turnos libres, sin bloquear', async () => {
    // Dos turnos y uno tomado: queda uno libre, así que la segunda invitación ya sobra.
    const { circleInvitations } = await renderInvitations(setup({ turns: 2, taken: 1 }));
    await invite('Hermano');
    await fireEvent.press(screen.getByLabelText('Cerrar'));
    expect(screen.queryByTestId('invitations-more-than-turns')).toBeNull();

    await invite('Tía Rosa');
    await fireEvent.press(screen.getByLabelText('Cerrar'));

    // Invitar sigue siendo posible: una invitación no reserva el turno (D17, decisión 5).
    expect(await screen.findByTestId('invitations-more-than-turns')).toBeTruthy();
    expect((await circleInvitations.listOf('c-1')).invitations).toHaveLength(2);
    expect(screen.getByTestId('invitations-invite')).toBeTruthy();
  });

  it('en una junta pública avisa de que la invitación no hace falta', async () => {
    await renderInvitations(setup({ private: false }));

    expect(await screen.findByTestId('invitations-not-private')).toBeTruthy();
  });

  it('si la lista falla, lo explica y permite reintentar', async () => {
    const adapters = setup();
    jest.spyOn(adapters.circleInvitations, 'listOf').mockRejectedValue(new Error('boom'));
    await renderInvitations(adapters);

    expect(await screen.findByRole('alert', {}, { timeout: 6000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });
});
