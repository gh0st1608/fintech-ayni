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
  settledAt: null,
  graceEndsOn: '2026-12-04',
  ...overrides,
});

function finance() {
  const repository = new InMemoryFinance();
  repository.delinquencyPages = {
    grace: { items: [item()], nextCursor: null, pending: [{ amount: 100_000, currency: 'PEN' }] },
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

  it('soporte no tiene acceso a la mora', async () => {
    renderApp({ path: '/delinquency', auth: signedIn(['support']), finance: finance() });
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Mora' })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('link', { name: 'Mora' })).not.toBeInTheDocument();
  });
});
