import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect, useRef } from 'react';

import { InstallmentOption } from '@/domain/circles/value-objects/InstallmentOption';
import { Slot } from '@/domain/circles/value-objects/Slot';
import { AppError } from '@/domain/shared/errors/AppError';
import { Money } from '@/domain/shared/value-objects/Money';
import { InMemoryCircleMembershipRepository } from '@/infrastructure/circles/InMemoryCircleMembershipRepository';
import { createTestContainer } from '@test/fakes/createTestContainer';
import { renderWithProviders } from '@test/renderWithProviders';

import { JoinFlowProvider, useJoinFlow } from './JoinFlowProvider';
import { JoinConfirmScreen } from './screens/JoinConfirmScreen';

const pen = (major: number) => Money.fromMajor(major, 'PEN');
const SLOT = Slot.create({
  position: 3,
  payoutPeriod: '2027-01',
  type: 'lowestFees',
  fee: pen(0),
  discount: pen(0),
  available: true,
});

/** Precarga los cuatro pasos del borrador. */
function Draft({ complete = true, slot = SLOT }: { complete?: boolean; slot?: Slot }) {
  const { draft, start, setInstallment, setSlot, setPayoutMethod } = useJoinFlow();
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !complete) return;
    started.current = true;
    start(pen(30_000));
  }, [complete, start]);
  useEffect(() => {
    if (draft.payoutAmount && !draft.installment) {
      setInstallment(InstallmentOption.create({ months: 10, installment: pen(3_000) }));
    } else if (draft.installment && !draft.slot) {
      setSlot(slot);
    } else if (draft.slot && !draft.payoutMethod) {
      setPayoutMethod('bankAccount');
    }
  }, [draft, slot, setInstallment, setSlot, setPayoutMethod]);
  return null;
}

async function renderConfirm({
  circleMembership = new InMemoryCircleMembershipRepository({ latencyMs: 0, startsOn: '2026-11' }),
  complete = true,
  withRoutes = false,
  slot = SLOT,
}: {
  circleMembership?: InMemoryCircleMembershipRepository;
  complete?: boolean;
  withRoutes?: boolean;
  slot?: Slot;
} = {}) {
  const handlers = {
    onStartOver: jest.fn(),
    onEditPayout: jest.fn(),
    onEditInstallment: jest.fn(),
    onEditSlot: jest.fn(),
    onEditPayoutMethod: jest.fn(),
    onDone: jest.fn(),
    onSign: jest.fn(),
    ...(withRoutes ? { onVerifyIdentity: jest.fn(), onIncreaseLimit: jest.fn() } : {}),
  };
  const test = createTestContainer({ circleMembership });
  const view = await renderWithProviders(
    <JoinFlowProvider>
      <Draft complete={complete} slot={slot} />
      <JoinConfirmScreen {...handlers} />
    </JoinFlowProvider>,
    test,
  );
  return { ...view, ...handlers, circleMembership, ids: test.adapters.ids };
}

const TERMS = 'Acepto los Términos de la junta, la política de pagos y la política de mora.';

/** Acepta los términos (si no lo están) y devuelve el botón de confirmar. */
async function submit() {
  const terms = await screen.findByRole('checkbox', { name: TERMS });
  await waitFor(() => expect(terms).toBeEnabled());
  if (!screen.queryByRole('checkbox', { name: TERMS, checked: true })) {
    await fireEvent.press(terms);
  }
  return screen.getByRole('button', { name: 'Confirmar y unirme' });
}

describe('JoinConfirmScreen', () => {
  describe('términos y diseño D2 (COPAYNI-86)', () => {
    it('no se puede confirmar sin aceptar los términos; al aceptarlos, envía su versión', async () => {
      const { circleMembership } = await renderConfirm();
      const join = jest.spyOn(circleMembership, 'join');
      const button = await screen.findByRole('button', { name: 'Confirmar y unirme' });
      await waitFor(() => expect(screen.getByRole('checkbox', { name: TERMS })).toBeEnabled());
      expect(button).toBeDisabled();
      await fireEvent.press(button);
      expect(join).not.toHaveBeenCalled();

      await fireEvent.press(await submit());
      await screen.findByTestId('join-success');
      expect(join).toHaveBeenCalledWith(
        expect.objectContaining({ termsVersion: '2026-11' }),
        expect.any(String),
      );
    });

    it('si los términos cambiaron, lo explica y pide aceptarlos de nuevo', async () => {
      const { circleMembership } = await renderConfirm();
      jest.spyOn(circleMembership, 'join').mockRejectedValueOnce(
        new AppError('validation', 'Outdated', {
          code: 'VALIDATION_ERROR',
          fieldErrors: { termsVersion: 'outdated' },
        }),
      );
      await fireEvent.press(await submit());
      expect(await screen.findByText(/Los términos de la junta cambiaron/)).toBeTruthy();
    });
  });

  it('resume los cuatro pasos y cada uno se puede editar', async () => {
    const { onEditSlot, onEditPayoutMethod } = await renderConfirm();
    const summary = await screen.findByTestId('join-summary');
    expect(summary).toHaveTextContent(/30\.?000/);
    expect(summary).toHaveTextContent(/3\.?000.*por mes · 10 meses/);
    expect(summary).toHaveTextContent(/ene\.? 2027 · Turno 3 · Menor costo/i);
    expect(summary).toHaveTextContent(/Cuenta bancaria/);

    await fireEvent.press(screen.getByRole('button', { name: 'Editar el turno de cobro' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Editar el método de cobro' }));
    expect(onEditSlot).toHaveBeenCalled();
    expect(onEditPayoutMethod).toHaveBeenCalled();
  });

  it('al confirmar reserva el turno y muestra el cobro y la primera cuota', async () => {
    const { onDone, circleMembership } = await renderConfirm();
    await fireEvent.press(await submit());

    const success = await screen.findByTestId('join-success');
    // El turno queda reservado, no firme: unirse ya no cierra el trámite (COPAYNI-89).
    expect(success).toHaveTextContent(/Reservamos tu turno/);
    expect(success).toHaveTextContent(/30\.?000.* en ene\.? 2027 \(turno 3 de 10\)/i);
    expect(success).toHaveTextContent(/primera cuota es de .*3\.?000.* en nov\.? 2026/i);
    expect(circleMembership.joinCount).toBe(1);

    await fireEvent.press(screen.getByRole('button', { name: 'Ver mis juntas' }));
    expect(onDone).toHaveBeenCalled();
  });

  it('tras unirse avisa que falta firmar y lleva a la firma (COPAYNI-89)', async () => {
    const { onSign } = await renderConfirm();
    await fireEvent.press(await submit());

    const pending = await screen.findByTestId('join-pending-signature');
    expect(pending).toHaveTextContent(/[Ff]alta firmar el contrato y el pagaré/);
    expect(pending).toHaveTextContent(/tu turno se libera/i);

    await fireEvent.press(screen.getByRole('button', { name: 'Firmar documentos' }));
    expect(onSign).toHaveBeenCalled();
  });

  it('al tomar una vacante muestra la primera cuota de su mes de ingreso y la puesta al día', async () => {
    /** El backend responde la unión a una vacante (COPAYNI-59): cuotas en cero antes de entrar. */
    class VacancyMembership extends InMemoryCircleMembershipRepository {
      override async join(...args: Parameters<InMemoryCircleMembershipRepository['join']>) {
        const joined = await super.join(...args);
        return {
          ...joined,
          installments: [0, 0, 0, 0, 0, 12_300, 12_300, 3_000, 3_000, 3_000].map(pen),
          catchUp: pen(15_000),
        };
      }
    }
    await renderConfirm({
      circleMembership: new VacancyMembership({ latencyMs: 0, startsOn: '2026-11' }),
    });
    await fireEvent.press(await submit());

    const success = await screen.findByTestId('join-success');
    expect(success).toHaveTextContent(/primera cuota es de .*12\.?300.* en abr\.? 2027/i);
    expect(success).toHaveTextContent(/incluyen .*15\.?000.* de puesta al día/i);
  });

  it('tras un fallo de red, reintentar usa la misma clave y crea una sola unión', async () => {
    const circleMembership = new InMemoryCircleMembershipRepository({ latencyMs: 0 });
    const original = circleMembership.join.bind(circleMembership);
    const join = jest
      .spyOn(circleMembership, 'join')
      .mockRejectedValueOnce(new AppError('network', 'offline'))
      .mockImplementation(original);
    await renderConfirm({ circleMembership });

    await fireEvent.press(await submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(/No hay conexión/);
    await fireEvent.press(await submit());

    expect(await screen.findByTestId('join-success')).toBeTruthy();
    expect(join.mock.calls.map(([, key]) => key)).toEqual(['key-1', 'key-1']);
    expect(circleMembership.joinCount).toBe(1);
  });

  it.each([
    [
      'PAYOUT_METHOD_REQUIRED',
      'Elige cómo quieres recibir tu pozo antes de unirte.',
      'Elegir el método de cobro',
      'onEditPayoutMethod',
    ],
    [
      'PAYOUT_METHOD_LIMIT_EXCEEDED',
      'El pozo supera el límite de tu método de cobro. Elige otro método.',
      'Elegir el método de cobro',
      'onEditPayoutMethod',
    ],
    [
      'SLOT_TAKEN',
      'Ese turno ya no está disponible. Elige otro.',
      'Elegir otro turno',
      'onEditSlot',
    ],
  ] as const)(
    'con %s explica el motivo y ofrece cómo resolverlo',
    async (code, message, action, handler) => {
      const view = await renderConfirm({
        circleMembership: new InMemoryCircleMembershipRepository({
          latencyMs: 0,
          rejectWith: code,
        }),
      });
      await fireEvent.press(await submit());

      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      await fireEvent.press(screen.getByRole('button', { name: action }));
      expect(view[handler]).toHaveBeenCalled();
    },
  );

  it.each([
    [
      'NATIONAL_ID_REQUIRED',
      /verificar tu National ID/,
      'Verificar mi National ID',
      'onVerifyIdentity',
    ],
    [
      'MONTHLY_LIMIT_EXCEEDED',
      /tus cuotas se pasan de tu límite mensual en/,
      'Aumentar mi límite',
      'onIncreaseLimit',
    ],
  ] as const)(
    'con %s solo ofrece la acción si la ruta existe',
    async (code, message, action, handler) => {
      await renderConfirm({
        circleMembership: new InMemoryCircleMembershipRepository({
          latencyMs: 0,
          rejectWith: code,
        }),
      });
      await fireEvent.press(await submit());
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByRole('button', { name: action })).toBeNull();
      screen.unmount();

      const view = await renderConfirm({
        circleMembership: new InMemoryCircleMembershipRepository({
          latencyMs: 0,
          rejectWith: code,
        }),
        withRoutes: true,
      });
      await fireEvent.press(await submit());
      await fireEvent.press(await screen.findByRole('button', { name: action }));
      expect((view as unknown as Record<string, jest.Mock>)[handler]).toHaveBeenCalled();
    },
  );

  it('al pasarse del límite mensual dice qué mes y en cuánto (COPAYNI-110)', async () => {
    // El límite se compara contra la suma del mes, no contra una cuota: en una junta semanal
    // caen cuatro o cinco cuotas en el mismo mes, y hay que decir cuál se pasa.
    await renderConfirm({
      circleMembership: new InMemoryCircleMembershipRepository({
        latencyMs: 0,
        startsOn: '2027-03',
        rejectWith: 'MONTHLY_LIMIT_EXCEEDED',
      }),
    });

    await fireEvent.press(await submit());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /En mar\.? 2027 tus cuotas se pasan de tu límite mensual en 1\.?500/,
    );
  });

  it('muestra la retención del payout antes de unirse (COPAYNI-60)', async () => {
    await renderConfirm({
      slot: Slot.create({
        position: 3,
        payoutPeriod: '2027-01',
        type: 'lowestFees',
        fee: pen(0),
        discount: pen(0),
        available: true,
        retention: pen(6_000),
      }),
    });
    expect(await screen.findByTestId('join-retention')).toHaveTextContent(
      /Se retendrán .*6\.?000.* para pagar automáticamente tus últimas 2 cuotas/,
    );
    // El payout menos la retención (D2, COPAYNI-86).
    expect(screen.getByTestId('join-net-payout')).toHaveTextContent(/Recibes en .*24\.?000/);
  });

  it('sin retención no la menciona', async () => {
    await renderConfirm();
    await screen.findByTestId('join-summary');
    expect(screen.queryByTestId('join-retention')).toBeNull();
    expect(screen.queryByTestId('join-net-payout')).toBeNull();
  });

  it('con SLOT_NOT_ALLOWED pide elegir otro turno (COPAYNI-60)', async () => {
    const { onEditSlot } = await renderConfirm({
      circleMembership: new InMemoryCircleMembershipRepository({
        latencyMs: 0,
        rejectWith: 'SLOT_NOT_ALLOWED',
      }),
    });
    await fireEvent.press(await submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(/Todavía no puedes tomar/);
    await fireEvent.press(screen.getByRole('button', { name: 'Elegir otro turno' }));
    expect(onEditSlot).toHaveBeenCalled();
  });

  it('con MEMBER_BLOCKED explica que debe pagar lo vencido más la mora y cuánto (COPAYNI-57)', async () => {
    await renderConfirm({
      circleMembership: new InMemoryCircleMembershipRepository({
        latencyMs: 0,
        rejectWith: 'MEMBER_BLOCKED',
      }),
    });
    await fireEvent.press(await submit());

    // Una cuota base de 3.000 más 3 % de mora; el pago llega con la pasarela, sin acción todavía.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /expulsado de una junta.*cargo por mora \(.*3\.?090.*\)/,
    );
    expect(
      screen.getAllByRole('button').map((button) => button.props.accessibilityLabel),
    ).not.toContain('Elegir otro turno');
  });

  it('con MEMBER_BLOCKED sin el monto explica el motivo igual', async () => {
    const circleMembership = new InMemoryCircleMembershipRepository({ latencyMs: 0 });
    jest
      .spyOn(circleMembership, 'join')
      .mockRejectedValueOnce(new AppError('conflict', 'no', { code: 'MEMBER_BLOCKED' }));
    await renderConfirm({ circleMembership });
    await fireEvent.press(await submit());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Fuiste expulsado de una junta por no pagar una cuota. Paga lo vencido más el cargo por mora para unirte a otra.',
    );
  });

  /**
   * Los rechazos de abrir una junta (COPAYNI-154). Antes de esto los tres caían en el mensaje
   * genérico de error, que no dice ni por qué ni cuánto falta.
   */
  describe('al abrir una junta', () => {
    const rejectOrigination = async (code: string, fieldErrors?: Record<string, string>) => {
      const circleMembership = new InMemoryCircleMembershipRepository({ latencyMs: 0 });
      jest
        .spyOn(circleMembership, 'join')
        .mockRejectedValueOnce(new AppError('business', 'no', { code, fieldErrors }));
      await renderConfirm({ circleMembership });
      await fireEvent.press(await submit());
      return screen.findByRole('alert');
    };

    it('con ORIGINATE_NOT_ALLOWED dice cuántas cuotas le faltan', async () => {
      const alert = await rejectOrigination('ORIGINATE_NOT_ALLOWED', {
        reason: 'payment_history_required',
        required: '6',
        current: '4',
      });
      expect(alert).toHaveTextContent(/necesitas 6 cuotas seguidas pagadas sin mora, y llevas 4/);
      // La salida es unirse a una junta ya abierta; listarlas es una pantalla que aún no existe.
      expect(alert).toHaveTextContent(/puedes unirte a una junta que ya esté abierta/);
    });

    it('con ORIGINATE_NOT_ALLOWED por expulsión no cuenta expulsiones', async () => {
      const alert = await rejectOrigination('ORIGINATE_NOT_ALLOWED', {
        reason: 'clean_record_required',
        required: '0',
        current: '1',
      });
      expect(alert).toHaveTextContent(/te expulsaron de una por no pagar/);
      expect(alert).not.toHaveTextContent(/\d/);
    });

    it('con un motivo que esta versión no conoce lo explica en genérico', async () => {
      const alert = await rejectOrigination('ORIGINATE_NOT_ALLOWED', {
        reason: 'something_new_required',
        required: '3',
        current: '1',
      });
      expect(alert).toHaveTextContent(/Todavía no puedes abrir una junta nueva/);
    });

    it('con ORIGINATE_NOT_ALLOWED sin cifras explica el motivo igual', async () => {
      const alert = await rejectOrigination('ORIGINATE_NOT_ALLOWED', {
        reason: 'completed_circle_required',
      });
      expect(alert).toHaveTextContent(/necesitas haber terminado una junta sin que te expulsaran/);
    });

    it('con OPEN_CIRCLE_LIMIT_REACHED dice cuántas tiene abiertas y que espere', async () => {
      const alert = await rejectOrigination('OPEN_CIRCLE_LIMIT_REACHED', {
        limit: '1',
        current: '1',
      });
      expect(alert).toHaveTextContent(/Ya tienes 1 junta abierta con esas mismas condiciones/);
      expect(alert).toHaveTextContent(/Espera a que arranque/);
    });

    it('con OPEN_CIRCLE_LIMIT_REACHED sin cifras explica el motivo igual', async () => {
      const alert = await rejectOrigination('OPEN_CIRCLE_LIMIT_REACHED');
      expect(alert).toHaveTextContent(/Ya tienes una junta abierta con esas mismas condiciones/);
    });
  });

  it('sin los pasos anteriores pide volver al paso 1', async () => {
    const { onStartOver } = await renderConfirm({ complete: false });
    expect(screen.getByRole('alert')).toHaveTextContent(/completa los cuatro pasos/);
    await fireEvent.press(screen.getByRole('button', { name: 'Elegir el monto' }));
    await waitFor(() => expect(onStartOver).toHaveBeenCalled());
  });
});
