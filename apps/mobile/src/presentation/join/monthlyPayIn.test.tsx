import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import { AppError } from '@/domain/shared/errors/AppError';
import { Money } from '@/domain/shared/value-objects/Money';
import { InstallmentOption } from '@/domain/circles/value-objects/InstallmentOption';
import type { CadenceOption } from '@/domain/circles/JoinConfig';
import { InMemoryCircleQuoteRepository } from '@/infrastructure/circles/InMemoryCircleQuoteRepository';
import { InMemoryJoinConfigRepository } from '@/infrastructure/circles/InMemoryJoinConfigRepository';
import { createTestContainer } from '@test/fakes/createTestContainer';
import { renderWithProviders } from '@test/renderWithProviders';

import { JoinFlowProvider, useJoinFlow } from './JoinFlowProvider';
import { MonthlyPayInScreen } from './screens/MonthlyPayInScreen';

const pen = (major: number) => Money.fromMajor(major, 'PEN');

/** Precarga el monto del paso 1 y muestra la cuota guardada en el borrador. */
function Draft({ payout }: { payout: number | null }) {
  const { draft, start } = useJoinFlow();
  const started = useRef(false);
  useEffect(() => {
    if (started.current || payout === null) return;
    started.current = true;
    start(pen(payout));
  }, [payout, start]);
  const installment = draft.installment;
  return (
    <Text testID="draft">
      {installment ? `${installment.turns}x${installment.installment.toMajor()}` : 'none'}
    </Text>
  );
}

/**
 * Elige una cuota y después cambia la frecuencia o el monto, como quien vuelve atrás en el
 * flujo (COPAYNI-116).
 */
function Rechooser({ change }: { change: 'cadence' | 'amount' }) {
  const { draft, start, setInstallment, setCadence, setPayoutAmount } = useJoinFlow();
  const step = useRef(0);
  useEffect(() => {
    if (step.current === 0) {
      step.current = 1;
      start(pen(30_000));
      return;
    }
    if (step.current === 1 && draft.installment) {
      step.current = 2;
      if (change === 'cadence') setCadence('weekly');
      else setPayoutAmount(pen(12_000));
    }
  }, [change, draft, setCadence, setPayoutAmount, start]);
  useEffect(() => {
    if (step.current === 1 && draft.payoutAmount && !draft.installment) {
      setInstallment(InstallmentOption.create({ turns: 10, installment: pen(3_000) }));
    }
  }, [draft, setInstallment]);
  return <Text testID="draft">{draft.installment ? 'con cuota' : 'none'}</Text>;
}

const WEEKLY: CadenceOption = { id: 'weekly', unit: 'Semana', turnDays: 7, default: false };
const MONTHLY: CadenceOption = { id: 'monthly', unit: 'Mes', turnDays: 30, default: true };

/** Un contenedor cuyo servidor ofrece más de una frecuencia, como cuando están habilitadas. */
const withCadences = (cadences: CadenceOption[]) =>
  createTestContainer({
    joinConfig: new InMemoryJoinConfigRepository('PEN', { latencyMs: 0, cadences }),
  });

async function renderPayIn({
  payout = 30_000 as number | null,
  setup = createTestContainer(),
} = {}) {
  const onEdit = jest.fn();
  const onEditCadence = jest.fn();
  const onNext = jest.fn();
  const view = await renderWithProviders(
    <JoinFlowProvider>
      <Draft payout={payout} />
      <MonthlyPayInScreen onEdit={onEdit} onEditCadence={onEditCadence} onNext={onNext} />
    </JoinFlowProvider>,
    setup,
  );
  return { ...view, onEdit, onEditCadence, onNext };
}

const option = (name: RegExp) => screen.findByRole('button', { name });

/** Arranca el flujo desde una junta recomendada, como "Únete ahora" (COPAYNI-128). */
function TargetDraft({ months }: { months: number }) {
  const { draft, start } = useJoinFlow();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start(pen(30_000), { circleId: 'r-1', months });
  }, [months, start]);
  const installment = draft.installment;
  return (
    <Text testID="draft">
      {installment ? `${installment.turns}x${installment.installment.toMajor()}` : 'none'}
    </Text>
  );
}

async function renderFromTarget(months: number) {
  const onNext = jest.fn();
  const view = await renderWithProviders(
    <JoinFlowProvider>
      <TargetDraft months={months} />
      <MonthlyPayInScreen onEdit={jest.fn()} onNext={onNext} />
    </JoinFlowProvider>,
    createTestContainer(),
  );
  return { ...view, onNext };
}

describe('MonthlyPayInScreen al unirse a una junta concreta (COPAYNI-128)', () => {
  it('toma la duración de esa junta y pasa al turno sin volver a preguntarla', async () => {
    const { onNext } = await renderFromTarget(10);

    await waitFor(() => expect(onNext).toHaveBeenCalled());
    // La cuota es la que calculó el servidor para esa duración, no una armada en la app.
    expect(screen.getByTestId('draft')).toHaveTextContent('10x3000');
    // Una sola vez: con la cuota ya en el borrador el salto no se repite, así que quien vuelve
    // atrás se queda en la lista y puede cambiar la duración.
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(await option(/3\.?000.*por mes.*10 meses/)).toBeTruthy();
  });

  it('si esa duración ya no se ofrece, se elige como siempre', async () => {
    // 7 turnos no reparte 30.000 en cuotas exactas, así que el servidor no lo ofrece: saltarse
    // el paso dejaría el borrador sin cuota.
    const { onNext } = await renderFromTarget(7);

    expect(await option(/3\.?000.*por mes.*10 meses/)).toBeTruthy();
    expect(onNext).not.toHaveBeenCalled();
    expect(screen.getByTestId('draft')).toHaveTextContent('none');
  });
});

describe('MonthlyPayInScreen tras cambiar un paso anterior (COPAYNI-116)', () => {
  it.each([
    ['cadence', /Cambiaste la frecuencia/],
    ['amount', /Cambiaste el monto/],
  ] as const)('avisa de que las opciones se recalcularon al cambiar %s', async (change, text) => {
    await renderWithProviders(
      <JoinFlowProvider>
        <Rechooser change={change} />
        <MonthlyPayInScreen onEdit={jest.fn()} onNext={jest.fn()} />
      </JoinFlowProvider>,
      createTestContainer(),
    );

    const notice = await screen.findByTestId('installment-recalculated');
    expect(notice).toHaveTextContent(text);
    // La cuota elegida se descartó: hay que volver a elegirla.
    expect(screen.getByTestId('draft')).toHaveTextContent('none');

    await fireEvent.press(screen.getByRole('button', { name: 'Entendido' }));
    expect(screen.queryByTestId('installment-recalculated')).toBeNull();
  });

  it('sin haber elegido cuota no avisa de nada', async () => {
    // Cambiar un paso antes de elegir los siguientes no recalcula nada que se haya visto.
    await renderPayIn();

    expect(screen.queryByTestId('installment-recalculated')).toBeNull();
  });
});

describe('MonthlyPayInScreen', () => {
  it('muestra el paso 2 de 4 con el resumen del monto y las combinaciones del backend', async () => {
    await renderPayIn();
    expect(screen.getByLabelText('Paso 2 de 4')).toBeTruthy();
    expect(screen.getByTestId('join-summary')).toHaveTextContent(/30\.000/);
    // Intl en español no agrupa los miles de 4 cifras: "5000", no "5.000".
    expect(await option(/5\.?000.*por mes.*6 meses/)).toBeTruthy();
    expect(await option(/3\.?000.*por mes.*10 meses/)).toBeTruthy();
    expect(await option(/2\.?500.*por mes.*12 meses/)).toBeTruthy();
    // El aviso no nombra ninguna cadencia: el mismo texto vale en semanal y en quincenal.
    expect(
      screen.getByText('Tu cuota puede variar según el costo o los descuentos de tu turno.'),
    ).toBeTruthy();
  });

  it('con una sola frecuencia el resumen es el de hoy: solo el monto', async () => {
    await renderPayIn();

    const summary = screen.getByTestId('join-summary');
    expect(summary).toHaveTextContent(/30\.000/);
    expect(screen.queryByRole('button', { name: 'Cambiar la frecuencia' })).toBeNull();
  });

  it('con varias frecuencias el resumen muestra la elegida y deja cambiarla (COPAYNI-116)', async () => {
    const { onEditCadence } = await renderPayIn({ setup: withCadences([MONTHLY, WEEKLY]) });

    // Las dos decisiones tomadas hasta aquí, en el orden en que se tomaron. Se espera al
    // contenido y no solo al nodo: el resumen aparece con el monto antes de que llegue la
    // configuración, así que encontrarlo no significa que ya traiga la frecuencia.
    const summary = await screen.findByTestId('join-summary');
    await waitFor(() => expect(summary).toHaveTextContent(/Mes/));
    expect(summary).toHaveTextContent(/30\.000/);

    await fireEvent.press(screen.getByRole('button', { name: 'Cambiar la frecuencia' }));
    expect(onEditCadence).toHaveBeenCalledTimes(1);
  });

  it('tocar una cuota la guarda en el borrador y pasa al turno (Figma 55:9334)', async () => {
    const { onNext } = await renderPayIn();
    await fireEvent.press(await option(/10 meses/));

    expect(screen.getByTestId('draft')).toHaveTextContent('10x3000');
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('Editar vuelve al paso 1', async () => {
    const { onEdit } = await renderPayIn();
    await fireEvent.press(screen.getByRole('button', { name: 'Editar el monto a recibir' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('una cuota que supera el límite mensual aparece deshabilitada con el motivo', async () => {
    const setup = createTestContainer({
      circleQuote: new InMemoryCircleQuoteRepository({ latencyMs: 0, monthlyPayInLimit: 3_000 }),
    });
    await renderPayIn({ setup });

    const exceeded = await option(/6 meses/);
    expect(exceeded).toBeDisabled();
    expect(exceeded).toHaveAccessibleName(/Supera tu límite mensual de cuotas/);
    expect(await option(/10 meses/)).toBeEnabled();
  });

  /*
   * Las duraciones ofrecidas son una decisión de producto, no lo único que la junta sabe
   * construir, así que no se dice que el monto no se puede repartir y se acaba ahí: se dicen los
   * montos que sí tienen duraciones, que es lo que pedía COPAYNI-161.
   */
  it('sin combinaciones posibles dice los montos cercanos que sí tienen duraciones', async () => {
    const setup = createTestContainer({
      circleQuote: new InMemoryCircleQuoteRepository({ latencyMs: 0, durations: [7] }),
    });
    await renderPayIn({ setup });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Las duraciones que ofrecemos hoy no reparten/,
    );
    // El de abajo y el de arriba, en ese orden; 28.000 y 31.500 son los múltiplos de 7 más
    // cercanos a 30.000 en el paso del slider.
    expect(await option(/28\.000 PEN sí: 7 meses de 4000 PEN/)).toBeTruthy();
    expect(await option(/31\.500 PEN sí: 7 meses de 4500 PEN/)).toBeTruthy();
  });

  it('tocar un monto cercano lo aplica y cotiza sin volver al paso 1', async () => {
    const { onEdit } = await renderPayIn({
      setup: createTestContainer({
        circleQuote: new InMemoryCircleQuoteRepository({ latencyMs: 0, durations: [7] }),
      }),
    });

    await fireEvent.press(await option(/28\.000 PEN sí/));

    expect(await option(/4000 PEN.*por mes.*7 meses/)).toBeTruthy();
    expect(screen.getByTestId('join-summary')).toHaveTextContent(/28\.000/);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('sin ningún monto cercano, explica por qué ese no se reparte', async () => {
    const circleQuote = new InMemoryCircleQuoteRepository({ latencyMs: 0 });
    circleQuote.listInstallmentOptions = jest.fn(() =>
      Promise.resolve({ options: [], alternatives: [] }),
    );
    await renderPayIn({ setup: createTestContainer({ circleQuote }) });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /ninguna cantidad de turnos da una cuota exacta/,
    );
    expect(screen.queryByText(/sí: /)).toBeNull();
  });

  it('con duraciones, dice que son las de hoy y no un límite', async () => {
    await renderPayIn();
    expect(await option(/6 meses/)).toBeTruthy();
    expect(
      screen.getByText('Estas son las duraciones que ofrecemos hoy para ese monto.'),
    ).toBeTruthy();
  });

  it('sin conexión muestra un error recuperable y conserva el monto', async () => {
    const circleQuote = new InMemoryCircleQuoteRepository({ latencyMs: 0 });
    const original = circleQuote.listInstallmentOptions.bind(circleQuote);
    let online = false;
    circleQuote.listInstallmentOptions = jest.fn((payout: Money) =>
      online ? original(payout) : Promise.reject(new AppError('network', 'offline')),
    );
    await renderPayIn({ setup: createTestContainer({ circleQuote }) });

    // La query reintenta dos veces los fallos transitorios (1 s y 2 s) antes de mostrar el error.
    expect(await screen.findByRole('alert', {}, { timeout: 6000 })).toHaveTextContent(
      /No hay conexión/,
    );
    expect(screen.getByTestId('join-summary')).toHaveTextContent(/30\.000/);
    online = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await option(/6 meses/)).toBeTruthy();
  }, 10_000);

  it('al volver del paso 3 conserva la cuota elegida', async () => {
    // Desmontar y montar la pantalla con el mismo borrador equivale a volver atrás.
    function Host() {
      const [mounted, setMounted] = useState(true);
      return (
        <JoinFlowProvider>
          <Draft payout={30_000} />
          <Text testID="toggle" onPress={() => setMounted((value) => !value)}>
            toggle
          </Text>
          {mounted && <MonthlyPayInScreen onEdit={jest.fn()} onNext={jest.fn()} />}
        </JoinFlowProvider>
      );
    }
    await renderWithProviders(<Host />);
    await fireEvent.press(await option(/12 meses/));

    await fireEvent.press(screen.getByTestId('toggle'));
    await fireEvent.press(screen.getByTestId('toggle'));

    expect(await option(/12 meses/)).toBeSelected();
    expect(await option(/10 meses/)).not.toBeSelected();
  });

  it('cambiar el monto en el paso 1 descarta la cuota elegida', async () => {
    function Host() {
      const { draft, setPayoutAmount } = useJoinFlow();
      return (
        <>
          <Text testID="change" onPress={() => setPayoutAmount(pen(60_000))}>
            change
          </Text>
          <Text testID="same" onPress={() => setPayoutAmount(draft.payoutAmount ?? pen(0))}>
            same
          </Text>
        </>
      );
    }
    await renderWithProviders(
      <JoinFlowProvider>
        <Draft payout={30_000} />
        <Host />
        <MonthlyPayInScreen onEdit={jest.fn()} onNext={jest.fn()} />
      </JoinFlowProvider>,
    );
    await fireEvent.press(await option(/12 meses/));

    await fireEvent.press(screen.getByTestId('same'));
    expect(screen.getByTestId('draft')).toHaveTextContent('12x2500');
    await fireEvent.press(screen.getByTestId('change'));
    expect(screen.getByTestId('draft')).toHaveTextContent('none');
  });

  it('sin monto elegido pide volver al paso 1', async () => {
    const { onEdit } = await renderPayIn({ payout: null });
    expect(screen.getByRole('alert')).toHaveTextContent('Primero elige el monto a recibir.');
    await fireEvent.press(screen.getByRole('button', { name: 'Elegir el monto' }));
    expect(onEdit).toHaveBeenCalled();
  });
});
