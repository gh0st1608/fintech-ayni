import { screen, waitFor, within } from '@testing-library/react';

import type { DebtDetail, DelinquencyItem } from '@/domain/finance/Delinquency';
import type { StaffRole } from '@/domain/staff/Staff';
import { InMemoryFinance, InMemoryStaffAuth, NOW } from '@test/fakes';
import { renderApp } from '@test/renderApp';

function signedIn(roles: StaffRole[]) {
  const auth = new InMemoryStaffAuth();
  auth.staff = {
    staffId: 'dev:ops@ayni.local',
    email: 'ops@ayni.local',
    roles,
    authenticatedAt: NOW,
  };
  return auth;
}

const item = (overrides: Partial<DelinquencyItem> = {}): DelinquencyItem => ({
  id: '00000000-0000-4000-a000-000000000001',
  circleId: '00000000-0000-4000-b000-000000000001',
  member: { userId: '00000000-0000-4000-c000-000000000001', name: 'Rosa Q.' },
  period: '2026-12',
  date: '2026-12-01',
  amount: { amount: 100_000, currency: 'PEN' },
  lateFee: null,
  waived: null,
  writtenOff: null,
  writtenOffAt: null,
  refundFrozenAt: null,
  revertedAt: null,
  settledAt: null,
  graceEndsOn: '2026-12-04',
  ...overrides,
});

function finance() {
  const repository = new InMemoryFinance();
  repository.delinquencyPages = {
    grace: {
      items: [item()],
      nextCursor: null,
      pending: [{ amount: 100_000, currency: 'PEN' }],
      writtenOff: [],
    },
    debts: {
      items: [
        item({
          id: '00000000-0000-4000-a000-000000000002',
          member: { userId: '00000000-0000-4000-c000-000000000002', name: 'Luis Q.' },
          lateFee: { amount: 5_000, currency: 'PEN' },
          graceEndsOn: null,
          settledAt: NOW,
        }),
      ],
      nextCursor: null,
      pending: [],
      writtenOff: [],
    },
  };
  return repository;
}

const PEN = (amount: number) => ({ amount, currency: 'PEN' });
const DEBT_ID = '00000000-0000-4000-a000-000000000002';

/** El desglose de Luis: cobró en enero y se le expulsó por la cuota del turno 3. */
const debtDetail = (overrides: Partial<DebtDetail> = {}): DebtDetail => ({
  id: DEBT_ID,
  circleId: '00000000-0000-4000-b000-000000000001',
  member: { userId: '00000000-0000-4000-c000-000000000002', name: 'Luis Q.' },
  period: '2027-03',
  expelledOn: '2027-03-05',
  settledAt: null,
  total: PEN(205_000),
  lateFee: PEN(5_000),
  breakdown: {
    overdue: [
      {
        turn: 3,
        label: 'Mes 3 · 2027-03-01',
        dueOn: '2027-03-01',
        amount: PEN(100_000),
        lateFee: PEN(5_000),
      },
    ],
    upcoming: [
      {
        turn: 4,
        label: 'Mes 4 · 2027-04-01',
        dueOn: '2027-04-01',
        amount: PEN(100_000),
        lateFee: null,
      },
    ],
    overdueSubtotal: PEN(100_000),
    upcomingSubtotal: PEN(100_000),
    principal: PEN(200_000),
    lateFee: PEN(5_000),
    retention: PEN(0),
    total: PEN(205_000),
  },
  waived: PEN(0),
  writtenOff: PEN(0),
  outstanding: PEN(205_000),
  waivers: [],
  writeOffs: [],
  closedByWriteOff: false,
  // Cobró el pozo en enero, así que no tiene devolución: el piso del 5 % no le aplica.
  paid: null,
  refund: null,
  frozenRefund: null,
  refundReleases: [],
  revertedAt: null,
  reversible: { can: false, blockedBy: 'circle_finished' },
  expulsionReversals: [],
  ...overrides,
});

describe('mora (COPAYNI-94)', () => {
  it('muestra quién está en gracia con lo pendiente y cambia de vista desde la URL', async () => {
    const repository = finance();
    const { user, router } = renderApp({
      path: '/delinquency',
      auth: signedIn(['operations']),
      finance: repository,
    });

    const table = await screen.findByRole('table', { name: 'En gracia' });
    expect(within(table).getByText('Rosa Q.')).toBeInTheDocument();
    expect(within(table).getByText(/Gracia hasta/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Pendiente' })).toHaveTextContent(/1,000\.00/);

    await user.click(screen.getByRole('button', { name: 'Deudas' }));
    const debts = await screen.findByRole('table', { name: 'Deudas' });
    expect(within(debts).getByText('Luis Q.')).toBeInTheDocument();
    expect(within(debts).getByText(/Saldada el/)).toBeInTheDocument();
    expect(router.state.location.search).toBe('?view=debts');
    expect(repository.delinquencyRequests.map(({ view }) => view)).toEqual(['grace', 'debts']);
  });

  it('una vista vacía lo dice', async () => {
    renderApp({
      path: '/delinquency?view=refunds',
      auth: signedIn(['finance']),
      finance: finance(),
    });
    expect(await screen.findByText('No hay nadie en esta vista')).toBeInTheDocument();
  });

  it('desglosa la deuda en vencidas y futuras, con el cargo aparte (COPAYNI-142)', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail();
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    // Las dos secciones responden a «me cobran meses en los que ya no estoy en la junta».
    const overdue = await screen.findByRole('heading', { name: 'Cuotas vencidas al expulsar' });
    expect(overdue).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cuotas que aún no vencían' })).toBeInTheDocument();
    // Cada cuota por su turno y su día, no por su mes (COPAYNI-118).
    expect(screen.getByText('Mes 3 · 2027-03-01')).toBeInTheDocument();
    expect(screen.getByText('Mes 4 · 2027-04-01')).toBeInTheDocument();
    // El cargo por mora va aparte del capital, y solo en la cuota que lo devengó.
    expect(screen.getByText(/\+ S\/ ?50\.00 de mora/)).toBeInTheDocument();
    // Capital y total son dos cifras distintas: el cargo no está sumado dentro del capital.
    const summary = within(screen.getByRole('region', { name: 'Resumen de la deuda' }));
    expect(summary.getByText('Capital').nextElementSibling).toHaveTextContent('S/ 2,000.00');
    expect(summary.getByText('Cargo por mora').nextElementSibling).toHaveTextContent('S/ 50.00');
    expect(summary.getByText('Total').nextElementSibling).toHaveTextContent('S/ 2,050.00');
    expect(repository.debtRequests).toEqual([DEBT_ID]);
  });

  it('sin desglose que cuadre, enseña el total y lo dice', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({ breakdown: null });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    expect(await screen.findByText(/No se pudo componer el desglose/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cuotas vencidas al expulsar' })).toBeNull();
  });

  it('finanzas propone condonar el cargo y la deuda baja cuando otra persona aprueba', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail();
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Condonar el cargo' }));
    // El techo se dice antes de escribir: el cargo aplicado menos lo ya condonado.
    expect(screen.getByText(/Como máximo S\/ ?50\.00/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Importe a condonar'), '30');
    await user.selectOptions(screen.getByLabelText('Motivo'), 'gateway_failure');
    await user.type(screen.getByLabelText('Nota'), 'Timeout de la pasarela');
    await user.click(screen.getByRole('button', { name: 'Proponer' }));

    // Se envía en unidades menores, como el backend las espera.
    await waitFor(() =>
      expect(repository.waiverInputs).toEqual([
        {
          expulsionId: DEBT_ID,
          amount: 3_000,
          reasonCode: 'gateway_failure',
          note: 'Timeout de la pasarela',
        },
      ]),
    );
    // Pendiente no condona: la deuda sigue igual y se ve quién tiene que decidir.
    expect(await screen.findByText(/Condonación propuesta: S\/ ?30\.00/)).toBeInTheDocument();
    expect(screen.queryByText('Cargo condonado')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Aprobar' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.waiverDecisions).toHaveLength(1));
    expect(repository.waiverDecisions[0]).toMatchObject({ action: 'approve' });
    // El cargo aplicado se sigue viendo; lo condonado resta aparte, con su motivo y su aprobador.
    const summary = within(await screen.findByRole('region', { name: 'Resumen de la deuda' }));
    expect(summary.getByText('Cargo por mora').nextElementSibling).toHaveTextContent('S/ 50.00');
    expect(summary.getByText('Cargo condonado').nextElementSibling).toHaveTextContent('S/ 30.00');
    expect(summary.getByText('Queda por cobrar').nextElementSibling).toHaveTextContent(
      'S/ 2,020.00',
    );
    const registered = within(screen.getByRole('list', { name: 'Condonaciones registradas' }));
    expect(registered.getByText(/Falló la pasarela/)).toBeInTheDocument();
    expect(registered.getByText(/Aprobó luis@ayni.local/)).toBeInTheDocument();
  });

  it('rechazar la condonación exige motivo y deja el cargo como está', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail();
    await repository.proposeLateFeeWaiver({
      expulsionId: DEBT_ID,
      amount: 3_000,
      reasonCode: 'goodwill',
      note: null,
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Rechazar' }));
    await user.type(screen.getByLabelText('Motivo'), 'El cobro sí se intentó');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.waiverDecisions).toHaveLength(1));
    expect(repository.waiverDecisions[0]).toMatchObject({
      action: 'reject',
      reason: 'El cobro sí se intentó',
    });
    expect(repository.debts[DEBT_ID].waivers).toEqual([]);
  });

  it('operaciones ve la deuda pero no condona el cargo', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail();
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['operations']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    expect(await screen.findByRole('region', { name: 'Resumen de la deuda' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Condonar el cargo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Quitar la deuda' })).toBeNull();
  });

  it('una persona propone la quita, otra la aprueba y la deuda queda cerrada (COPAYNI-144)', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail();
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Quitar la deuda' }));
    // El techo que se ofrece es el saldo: quien ya cobró el pozo no tiene devolución que proteger.
    expect(screen.getByText(/Como máximo S\/ 2,050\.00, que es el saldo pendiente/)).toBeVisible();
    await user.type(screen.getByLabelText('Importe a quitar'), '2050');
    await user.selectOptions(screen.getByLabelText('Motivo'), 'cost_exceeds_debt');
    await user.type(screen.getByLabelText('Nota'), 'Cuesta más gestionarlo');
    await user.click(screen.getByRole('button', { name: 'Proponer' }));

    await waitFor(() => expect(repository.writeOffInputs).toHaveLength(1));
    expect(repository.writeOffInputs[0]).toEqual({
      expulsionId: DEBT_ID,
      amount: 205_000,
      reasonCode: 'cost_exceeds_debt',
      note: 'Cuesta más gestionarlo',
    });
    // Proponer no quita nada: el saldo sigue entero hasta que otra persona apruebe.
    expect(repository.debts[DEBT_ID].writeOffs).toEqual([]);
    expect(await screen.findByText(/Quita propuesta/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Aprobar' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.writeOffDecisions).toHaveLength(1));
    expect(repository.writeOffDecisions[0]).toMatchObject({ action: 'approve' });
    // La deuda original se sigue viendo; lo quitado resta aparte, con su motivo y su aprobador.
    const summary = within(await screen.findByRole('region', { name: 'Resumen de la deuda' }));
    expect(summary.getByText('Total').nextElementSibling).toHaveTextContent('S/ 2,050.00');
    expect(summary.getByText('Deuda quitada').nextElementSibling).toHaveTextContent('S/ 2,050.00');
    expect(summary.getByText('Queda por cobrar').nextElementSibling).toHaveTextContent('S/ 0.00');
    const registered = within(await screen.findByRole('list', { name: 'Quitas registradas' }));
    expect(registered.getByText(/Cuesta más que la deuda/)).toBeInTheDocument();
    expect(registered.getByText(/Aprobó luis@ayni.local/)).toBeInTheDocument();
    expect(await screen.findByText(/cerrada por quita/)).toBeVisible();
  });

  it('con la devolución por encima del piso, el techo de la quita baja y lo dice', async () => {
    const repository = finance();
    // Una junta que congeló el 2 %: recupera 3.920 de los 4.000 que pagó, 120 más de lo que el
    // piso del 5 % permite (3.800), así que la quita no puede además perdonar ese exceso.
    repository.debts[DEBT_ID] = debtDetail({
      total: PEN(100_000),
      lateFee: PEN(0),
      breakdown: null,
      outstanding: PEN(100_000),
      paid: PEN(400_000),
      refund: PEN(392_000),
      // Con la deuda viva, esa devolución está retenida: así es como llega de la junta cerrada.
      frozenRefund: PEN(392_000),
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    const summary = within(await screen.findByRole('region', { name: 'Resumen de la deuda' }));
    expect(
      summary.getByText('Devolución bloqueada por deuda activa').nextElementSibling,
    ).toHaveTextContent('S/ 3,920.00');

    await user.click(screen.getByRole('button', { name: 'Quitar la deuda' }));
    expect(
      screen.getByText(/Como máximo S\/ 880\.00: el piso del 5 % de penalidad no deja quitar/),
    ).toBeVisible();
  });

  it('rechazar la quita exige motivo y deja la deuda viva', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail();
    await repository.proposeDebtWriteOff({
      expulsionId: DEBT_ID,
      amount: 50_000,
      reasonCode: 'unlocatable',
      note: null,
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Rechazar' }));
    await user.type(screen.getByLabelText('Motivo'), 'Hay un teléfono nuevo');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.writeOffDecisions).toHaveLength(1));
    expect(repository.writeOffDecisions[0]).toMatchObject({
      action: 'reject',
      reason: 'Hay un teléfono nuevo',
    });
    expect(repository.debts[DEBT_ID].writeOffs).toEqual([]);
    expect(repository.debts[DEBT_ID].closedByWriteOff).toBe(false);
  });

  it('una devolución retenida se ve retenida, no pendiente de pagar (opción X)', async () => {
    // pending-scope §3.1: están las dos sin pagar y no son lo mismo. La retenida tiene un motivo
    // —su dueño debe— y se suelta sola al cobrar la deuda; la otra solo espera a que la junta
    // cierre. Llamar «Pendiente» a las dos escondía esa diferencia en la pestaña de devoluciones.
    const repository = finance();
    repository.delinquencyPages.refunds = {
      items: [
        item({
          id: '00000000-0000-4000-a000-000000000003',
          member: { userId: '00000000-0000-4000-c000-000000000003', name: 'Rosa Q.' },
          amount: PEN(380_000),
          graceEndsOn: null,
          refundFrozenAt: NOW,
        }),
        item({
          id: '00000000-0000-4000-a000-000000000004',
          member: { userId: '00000000-0000-4000-c000-000000000004', name: 'Ema Q.' },
          amount: PEN(190_000),
          graceEndsOn: null,
        }),
      ],
      nextCursor: null,
      pending: [PEN(570_000)],
      writtenOff: [],
    };
    renderApp({
      path: '/delinquency?view=refunds',
      auth: signedIn(['finance']),
      finance: repository,
    });

    expect(await screen.findByText(/Bloqueada por deuda activa/)).toBeInTheDocument();
    expect(screen.getByText('Pendiente')).toBeInTheDocument();
  });

  it('en el detalle, la devolución retenida dice por qué lo está', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({
      paid: PEN(400_000),
      refund: PEN(380_000),
      frozenRefund: PEN(380_000),
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    const summary = within(screen.getByRole('region', { name: 'Resumen de la deuda' }));
    expect(
      summary.getByText('Devolución bloqueada por deuda activa').nextElementSibling,
    ).toHaveTextContent('S/ 3,800.00');
  });

  it('una devolución que solo espera el cierre no se anuncia como bloqueada', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({ paid: PEN(400_000), refund: PEN(380_000) });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    const summary = within(screen.getByRole('region', { name: 'Resumen de la deuda' }));
    expect(summary.getByText('Su devolución').nextElementSibling).toHaveTextContent('S/ 3,800.00');
    expect(summary.queryByText(/bloqueada por deuda activa/i)).toBeNull();
  });

  it('una persona propone liberar la devolución retenida y otra la aprueba (COPAYNI-145)', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({
      paid: PEN(400_000),
      refund: PEN(380_000),
      frozenRefund: PEN(380_000),
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Liberar la devolución' }));
    // El importe no se escribe: es su devolución entera, y el diálogo dice que la deuda sigue.
    expect(screen.queryByLabelText(/Importe/)).toBeNull();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Se le devolverán/)).toHaveTextContent('S/ 3,800.00');
    expect(dialog.getByText(/Su deuda seguirá viva por S\/ 2,050\.00/)).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Motivo'), 'settlement_agreement');
    await user.type(screen.getByLabelText('Nota'), 'Acuerdo firmado el 12/06');
    await user.click(screen.getByRole('button', { name: 'Proponer' }));

    await waitFor(() => expect(repository.releaseInputs).toHaveLength(1));
    expect(repository.releaseInputs[0]).toEqual({
      expulsionId: DEBT_ID,
      reasonCode: 'settlement_agreement',
      note: 'Acuerdo firmado el 12/06',
    });
    // Proponer no paga: sigue retenida hasta que otra persona apruebe.
    expect(repository.debts[DEBT_ID].frozenRefund).toEqual(PEN(380_000));
    expect(await screen.findByText(/Liberación propuesta/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Aprobar' }));
    expect(screen.getByText(/Se le transferirán S\/ 3,800\.00/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.releaseDecisions).toHaveLength(1));
    expect(repository.releaseDecisions[0]).toMatchObject({ action: 'approve' });
    const registered = within(
      await screen.findByRole('list', { name: 'Liberaciones registradas' }),
    );
    expect(
      registered.getByText(/Devolución liberada: S\/ 3,800\.00 · Acuerdo de pago/),
    ).toBeVisible();
    expect(registered.getByText(/Aprobó luis@ayni.local/)).toBeInTheDocument();
    // Y la deuda sigue entera: liberar no cobra ni cierra nada.
    const summary = within(screen.getByRole('region', { name: 'Resumen de la deuda' }));
    expect(summary.getByText('Total').nextElementSibling).toHaveTextContent('S/ 2,050.00');
    expect(summary.queryByText('Devolución bloqueada por deuda activa')).toBeNull();
  });

  it('rechazar la liberación exige motivo y deja la devolución retenida', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({
      paid: PEN(400_000),
      refund: PEN(380_000),
      frozenRefund: PEN(380_000),
    });
    await repository.proposeRefundRelease({
      expulsionId: DEBT_ID,
      reasonCode: 'debt_written_off',
      note: null,
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Rechazar' }));
    await user.type(screen.getByLabelText('Motivo'), 'La quita no está aprobada todavía');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.releaseDecisions).toHaveLength(1));
    expect(repository.releaseDecisions[0]).toMatchObject({
      action: 'reject',
      reason: 'La quita no está aprobada todavía',
    });
    expect(repository.debts[DEBT_ID].frozenRefund).toEqual(PEN(380_000));
    expect(repository.debts[DEBT_ID].refundReleases).toEqual([]);
  });

  it('una devolución que no está retenida no se ofrece liberar', async () => {
    // Sin retención no hay excepción que hacer: o ya se pagó al cerrar, o la junta sigue en curso.
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({ paid: PEN(400_000), refund: PEN(380_000) });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['finance']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    expect(await screen.findByRole('region', { name: 'Resumen de la deuda' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Liberar la devolución' })).toBeNull();
  });

  it('operaciones ve la devolución retenida pero no la libera', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({
      paid: PEN(400_000),
      refund: PEN(380_000),
      frozenRefund: PEN(380_000),
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['operations']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    const summary = within(await screen.findByRole('region', { name: 'Resumen de la deuda' }));
    expect(
      summary.getByText('Devolución bloqueada por deuda activa').nextElementSibling,
    ).toHaveTextContent('S/ 3,800.00');
    expect(screen.queryByRole('button', { name: 'Liberar la devolución' })).toBeNull();
  });

  it('operaciones propone revertir la expulsión y otra persona la aprueba (COPAYNI-146)', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({ reversible: { can: true, blockedBy: null } });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['operations']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Revertir la expulsión' }));
    // No se elige qué se deshace ni cuánto: solo por qué la expulsión no debió ocurrir.
    expect(screen.queryByLabelText(/Importe/)).toBeNull();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Volverá a la junta con su turno/)).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Motivo'), 'payment_in_transit');
    await user.type(screen.getByLabelText('Nota'), 'El abono entró el 2 y se aplicó el 5');
    await user.click(screen.getByRole('button', { name: 'Proponer' }));

    await waitFor(() => expect(repository.reversalInputs).toHaveLength(1));
    expect(repository.reversalInputs[0]).toEqual({
      expulsionId: DEBT_ID,
      reasonCode: 'payment_in_transit',
      note: 'El abono entró el 2 y se aplicó el 5',
    });
    // Proponer no deshace: la expulsión sigue en pie hasta que otra persona apruebe.
    expect(repository.debts[DEBT_ID].revertedAt).toBeNull();
    expect(await screen.findByText(/Reversión propuesta/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Aprobar' }));
    expect(screen.getByText(/su deuda dejará de existir/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.reversalDecisions).toHaveLength(1));
    expect(repository.reversalDecisions[0]).toMatchObject({ action: 'approve' });
    const registered = within(await screen.findByRole('list', { name: 'Reversiones registradas' }));
    expect(registered.getByText(/Expulsión revertida · El pago estaba en camino/)).toBeVisible();
    expect(registered.getByText(/Aprobó luis@ayni.local/)).toBeInTheDocument();
  });

  it('rechazar la reversión exige motivo y deja al miembro fuera', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({ reversible: { can: true, blockedBy: null } });
    await repository.proposeExpulsionReversal({
      expulsionId: DEBT_ID,
      reasonCode: 'gateway_outage',
      note: null,
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['operations']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));
    await user.click(await screen.findByRole('button', { name: 'Rechazar' }));
    await user.type(screen.getByLabelText('Motivo'), 'El cobro sí se intentó tres veces');
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(repository.reversalDecisions).toHaveLength(1));
    expect(repository.reversalDecisions[0]).toMatchObject({
      action: 'reject',
      reason: 'El cobro sí se intentó tres veces',
    });
    expect(repository.debts[DEBT_ID].revertedAt).toBeNull();
    expect(repository.debts[DEBT_ID].expulsionReversals).toEqual([]);
  });

  it('cuando ya no se puede revertir dice por qué, en vez de ofrecer un botón que falla', async () => {
    const repository = finance();
    repository.debts[DEBT_ID] = debtDetail({
      reversible: { can: false, blockedBy: 'turn_taken' },
    });
    const { user } = renderApp({
      path: '/delinquency?view=debts',
      auth: signedIn(['operations']),
      finance: repository,
    });

    await user.click(await screen.findByRole('button', { name: 'Ver desglose' }));

    expect(
      await screen.findByText(/No se puede revertir: otro miembro ya tomó ese turno/),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Revertir la expulsión' })).toBeNull();
  });

  it('soporte no tiene acceso a la mora', async () => {
    renderApp({ path: '/delinquency', auth: signedIn(['support']), finance: finance() });
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Mora' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('link', { name: 'Mora' })).not.toBeInTheDocument();
  });
});
