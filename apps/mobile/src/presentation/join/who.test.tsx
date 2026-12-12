import { fireEvent, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { InstallmentOption } from '@/domain/circles/value-objects/InstallmentOption';
import { Money } from '@/domain/shared/value-objects/Money';
import { createTestContainer } from '@test/fakes/createTestContainer';
import { renderWithProviders } from '@test/renderWithProviders';

import { JoinFlowProvider, useJoinFlow } from './JoinFlowProvider';
import { WhoScreen } from './screens/WhoScreen';

/**
 * El paso «con quién quieres ahorrar» del flujo de unión (D17, maqueta 3a; COPAYNI-161).
 *
 * Arranca en «con quien sea», que es lo que eran todas las juntas: continuar sin tocar nada deja
 * el flujo público de siempre, el que ve la app publicada.
 */
const pen = (major: number) => Money.fromMajor(major, 'PEN');

/** Muestra lo que el borrador lleva guardado, para ver qué sobrevive al cambio. */
function Draft() {
  const { draft, setPayoutAmount, setInstallment } = useJoinFlow();
  return (
    <>
      <Text testID="draft-visibility">{draft.visibility}</Text>
      <Text testID="draft-amount">{draft.payoutAmount?.amount ?? 'sin monto'}</Text>
      <Text testID="draft-installment">{draft.installment?.turns ?? 'sin cuota'}</Text>
      <Text
        testID="quote"
        accessibilityRole="button"
        onPress={() => {
          setPayoutAmount(pen(6_000));
          setInstallment(InstallmentOption.create({ months: 6, installment: pen(1_000) }));
        }}
      >
        cotizar
      </Text>
    </>
  );
}

async function renderWho() {
  const onNext = jest.fn();
  const view = await renderWithProviders(
    <JoinFlowProvider>
      <Draft />
      <WhoScreen onNext={onNext} />
    </JoinFlowProvider>,
    createTestContainer(),
  );
  return { ...view, onNext };
}

describe('WhoScreen (D17 3a, COPAYNI-161)', () => {
  it('ofrece las dos opciones y arranca en «con quien sea»', async () => {
    await renderWho();

    expect(await screen.findByText('¿Con quién quieres ahorrar?')).toBeTruthy();
    const publicOption = screen.getByTestId('join-who-public');
    const privateOption = screen.getByTestId('join-who-private');
    expect(publicOption).toHaveTextContent(/Con quien sea/);
    expect(privateOption).toHaveTextContent(/Solo con gente que yo invite/);
    // Lo que no cambia se dice: «privada» no es otro producto.
    expect(screen.getByText(/las cuotas, el pozo y el pagaré funcionan igual/i)).toBeTruthy();
    // La pública es la elegida sin tocar nada, y es la única sin etiqueta: es la que ya existía.
    expect(screen.getByTestId('draft-visibility')).toHaveTextContent('public');
    expect(privateOption).toHaveTextContent(/Nuevo/);
    expect(publicOption).not.toHaveTextContent(/Nuevo/);
  });

  it('continuar sin tocar nada sigue el camino público', async () => {
    const { onNext } = await renderWho();

    await fireEvent.press(await screen.findByTestId('join-who-next'));

    expect(onNext).toHaveBeenCalled();
    expect(screen.getByTestId('draft-visibility')).toHaveTextContent('public');
  });

  it('elegir la privada la guarda en el borrador y descarta lo ya cotizado', async () => {
    await renderWho();
    await fireEvent.press(screen.getByTestId('quote'));
    expect(screen.getByTestId('draft-installment')).toHaveTextContent('6');

    await fireEvent.press(screen.getByTestId('join-who-private'));

    expect(screen.getByTestId('draft-visibility')).toHaveTextContent('private');
    // El monto es la cesta y no depende de con quién: sobrevive. La cuota se recotiza, porque los
    // turnos de una junta que todavía no existe no son los del pool.
    expect(screen.getByTestId('draft-amount')).toHaveTextContent('600000');
    expect(screen.getByTestId('draft-installment')).toHaveTextContent('sin cuota');
  });

  it('volver a la misma opción no descarta nada', async () => {
    await renderWho();
    await fireEvent.press(screen.getByTestId('quote'));

    await fireEvent.press(screen.getByTestId('join-who-public'));

    expect(screen.getByTestId('draft-visibility')).toHaveTextContent('public');
    expect(screen.getByTestId('draft-installment')).toHaveTextContent('6');
  });
});
