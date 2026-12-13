import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import { InMemoryCircleInvitationsRepository } from '@/infrastructure/circles/InMemoryCircleInvitationsRepository';
import { InMemoryCircleMembershipRepository } from '@/infrastructure/circles/InMemoryCircleMembershipRepository';
import { InMemoryCircleQuoteRepository } from '@/infrastructure/circles/InMemoryCircleQuoteRepository';
import { createTestContainer } from '@test/fakes/createTestContainer';
import { renderWithProviders } from '@test/renderWithProviders';

import { EnterInvitationCodeScreen } from './screens/EnterInvitationCodeScreen';
import { InvitationScreen } from './screens/InvitationScreen';
import { useRefreshInvitation } from './useInvitation';

/** Vuelve a leer la invitación, como hace la ruta al recuperar el foco. */
function Refresher({ code }: { code: string }) {
  const refresh = useRefreshInvitation(code);
  return (
    <Pressable testID="refresh" accessibilityRole="button" onPress={() => void refresh()}>
      <Text>refrescar</Text>
    </Pressable>
  );
}

/** Los códigos sembrados del falso, uno por estado (COPAYNI-162). */
const OPEN = 'AYNA2345';
const REVOKED = 'AYNA2346';
const EXPIRED = 'AYNA2347';
const USED = 'AYNA2349';
const FULL = 'AYNA2352';
const MEMBER = 'AYNA2354';

const TERMS = 'Acepto los Términos de la junta, la política de pagos y la política de mora.';

function setup(options: { notAllowed?: 'identityRequired' } = {}) {
  const circleMembership = new InMemoryCircleMembershipRepository({
    latencyMs: 0,
    startsOn: '2027-06',
  });
  const circleQuote = new InMemoryCircleQuoteRepository({
    latencyMs: 0,
    startsOn: '2027-06',
    circleId: 'fake-private-circle',
    // La junta sembrada tiene seis turnos y solo el último libre, como la maqueta 4a.
    takenPositions: [1, 2, 3, 4, 5],
    notAllowed: options.notAllowed ? { highestReturn: options.notAllowed } : undefined,
  });
  const circleInvitations = new InMemoryCircleInvitationsRepository({
    latencyMs: 0,
    currency: 'PEN',
    membership: circleMembership,
    quote: circleQuote,
  });
  return { circleMembership, circleQuote, circleInvitations };
}

async function renderInvitation(code: string, adapters = setup()) {
  const handlers = {
    onOpenCircle: jest.fn(),
    onBrowseCircles: jest.fn(),
    onEnterAnotherCode: jest.fn(),
    onVerifyIdentity: jest.fn(),
    onDone: jest.fn(),
    onSign: jest.fn(),
  };
  const container = createTestContainer(adapters);
  const view = await renderWithProviders(
    <>
      <Refresher code={code} />
      <InvitationScreen code={code} {...handlers} />
    </>,
    container,
  );
  return { ...view, ...handlers, ...adapters };
}

/** Acepta los términos y devuelve el botón de entrar. */
async function acceptButton() {
  const terms = await screen.findByRole('checkbox', { name: TERMS });
  await waitFor(() => expect(terms).toBeEnabled());
  if (!screen.queryByRole('checkbox', { name: TERMS, checked: true })) {
    await fireEvent.press(terms);
  }
  return screen.getByTestId('invitation-accept');
}

describe('Entrar con la invitación (D17 4a, COPAYNI-162)', () => {
  it('muestra las condiciones reales antes de decidir: el pozo, la cuota, el turno y su fecha', async () => {
    await renderInvitation(OPEN);

    const offer = await screen.findByTestId('invitation-offer');
    expect(screen.getByText('Te invitaron a una junta')).toBeTruthy();
    // El pozo de la junta sembrada (3.000) y su cuota base (500), no las de ninguna otra.
    expect(offer).toHaveTextContent(/3\.?000/);
    expect(offer).toHaveTextContent(/500/);
    // «El 6.º, el último»: el ordinal solo no dice si cobra pronto o al final.
    expect(screen.getByText('El 6.º, el último')).toBeTruthy();
    expect(screen.getByText('Es el único turno que queda libre.')).toBeTruthy();
    // Y lo que la invitación no exime, dicho antes de aceptar.
    expect(screen.getByTestId('invitation-rules')).toBeTruthy();
  });

  it('mirarla no la consume: se puede volver a abrir y sigue sirviendo', async () => {
    const adapters = setup();
    await renderInvitation(OPEN, adapters);
    await screen.findByTestId('invitation-offer');

    const again = await adapters.circleInvitations.preview(OPEN);
    expect(again.state).toBe('open');
  });

  it('no deja entrar sin aceptar los términos, y al aceptarlos entra con su turno', async () => {
    const { circleMembership } = await renderInvitation(OPEN);
    const join = jest.spyOn(circleMembership, 'join');

    const button = await screen.findByTestId('invitation-accept');
    expect(button).toBeDisabled();

    await fireEvent.press(await acceptButton());

    expect(await screen.findByTestId('join-success')).toBeTruthy();
    // Entra a la junta de la invitación, con el turno que quedaba y la versión de los términos.
    expect(join).toHaveBeenCalledWith(
      expect.objectContaining({
        circleId: 'fake-private-circle',
        position: 6,
        termsVersion: '2026-11',
      }),
      expect.any(String),
    );
    // Unirse reserva el turno; sin firmar no queda firme (COPAYNI-89).
    expect(screen.getByTestId('join-pending-signature')).toBeTruthy();
  });

  it('entrar la consume: al reabrir el enlace dice que ya está dentro, no que la usó otro', async () => {
    const adapters = setup();
    await renderInvitation(OPEN, adapters);
    await fireEvent.press(await acceptButton());
    await screen.findByTestId('join-success');

    const again = await adapters.circleInvitations.preview(OPEN);
    expect(again.state).toBe('alreadyMember');
  });

  it('al volver a la pantalla, lo que se acaba de decidir no se reemplaza por el estado nuevo', async () => {
    await renderInvitation(OPEN);
    await fireEvent.press(await acceptButton());
    await screen.findByTestId('join-success');

    // La invitación ya dice «ya estás dentro», y es verdad; no es lo que hay que leer ahora.
    await fireEvent.press(screen.getByTestId('refresh'));

    expect(screen.getByTestId('join-success')).toBeTruthy();
    expect(screen.queryByTestId('invitation-already-member')).toBeNull();
  });

  it('rechazar no registra nada contra quien rechaza y lo dice', async () => {
    const adapters = setup();
    await renderInvitation(OPEN, adapters);

    await fireEvent.press(await screen.findByTestId('invitation-decline'));

    expect(await screen.findByTestId('invitation-declined')).toBeTruthy();
    expect(screen.getByText('Rechazaste la invitación')).toBeTruthy();
    expect(screen.getByText(/No queda nada registrado contra ti/)).toBeTruthy();
    expect((await adapters.circleInvitations.preview(OPEN)).state).toBe('declined');
  });

  it('el requisito del turno se dice antes de aceptar, sin culpar a quien invitó (maqueta 4c)', async () => {
    const { onVerifyIdentity } = await renderInvitation(
      OPEN,
      setup({ notAllowed: 'identityRequired' }),
    );

    expect(await screen.findByTestId('invitation-requirement')).toBeTruthy();
    expect(screen.getByText('Falta verificar tu identidad')).toBeTruthy();
    // La invitación no se pierde: el turno sigue guardado para cuando vuelva.
    expect(screen.getByTestId('invitation-turn-kept')).toBeTruthy();
    expect(screen.queryByTestId('invitation-accept')).toBeNull();

    await fireEvent.press(screen.getByTestId('invitation-verify-identity'));
    expect(onVerifyIdentity).toHaveBeenCalled();
  });
});

describe('Invitaciones que ya no sirven (D17 4b, COPAYNI-162)', () => {
  it.each([
    [USED, 'invitation-alreadyUsed', 'Esta invitación ya se usó'],
    [REVOKED, 'invitation-revoked', 'Esta invitación fue anulada'],
    [EXPIRED, 'invitation-expired', 'Esta invitación venció'],
  ])('%s dice cuál de las cosas pasó y da una salida', async (code, testID, title) => {
    const { onBrowseCircles } = await renderInvitation(code);

    expect(await screen.findByTestId(testID)).toBeTruthy();
    expect(screen.getByText(title)).toBeTruthy();
    // Y no se enseñan las condiciones de una junta a la que ya no se puede entrar.
    expect(screen.queryByTestId('invitation-offer')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Ver otras juntas' }));
    expect(onBrowseCircles).toHaveBeenCalled();
  });

  it('con la junta llena dice que no se le metió en ninguna otra', async () => {
    await renderInvitation(FULL);

    expect(await screen.findByTestId('invitation-full')).toBeTruthy();
    expect(screen.getByText('La junta ya no tiene turnos libres')).toBeTruthy();
    expect(screen.getByText(/No te metimos en ninguna otra/)).toBeTruthy();
  });

  it('a quien ya está dentro le ofrece abrir su junta, no un error', async () => {
    const { onOpenCircle } = await renderInvitation(MEMBER);

    expect(await screen.findByTestId('invitation-already-member')).toBeTruthy();
    expect(screen.getByText('Ya estás en esta junta')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Ver la junta' }));
    expect(onOpenCircle).toHaveBeenCalledWith('fake-private-circle');
  });

  it('un código que no existe no se reintenta: ofrece escribir otro', async () => {
    const { onEnterAnotherCode } = await renderInvitation('ZZZZ2345');

    expect(await screen.findByTestId('invitation-wrong-code')).toBeTruthy();
    expect(screen.getByText('No encontramos esa invitación')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Escribir otro código' }));
    expect(onEnterAnotherCode).toHaveBeenCalled();
  });
});

describe('Teclear el código (COPAYNI-162)', () => {
  async function renderCode() {
    const onFound = jest.fn();
    await renderWithProviders(
      <EnterInvitationCodeScreen onFound={onFound} />,
      createTestContainer(setup()),
    );
    return { onFound };
  }

  it('normaliza lo que se teclea al dictado: minúsculas, espacios y guiones', async () => {
    const { onFound } = await renderCode();

    await fireEvent.changeText(screen.getByTestId('invitation-code-input'), 'ayna-2345');
    await fireEvent.press(screen.getByTestId('invitation-code-submit'));

    expect(onFound).toHaveBeenCalledWith('AYNA2345');
  });

  it('no adivina una letra que no está en el alfabeto: lo dice y no navega', async () => {
    const { onFound } = await renderCode();

    // Una O en vez de un cero: corregirla podría llevar a la junta de otra persona.
    await fireEvent.changeText(screen.getByTestId('invitation-code-input'), 'AYNAO345');
    await fireEvent.press(screen.getByTestId('invitation-code-submit'));

    expect(onFound).not.toHaveBeenCalled();
    expect(screen.getByText(/Revisa el código/)).toBeTruthy();
  });
});
