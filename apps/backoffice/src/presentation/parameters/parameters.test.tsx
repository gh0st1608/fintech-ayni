import { screen, within } from '@testing-library/react';

import type { StaffRole } from '@/domain/staff/Staff';
import { businessParameter, InMemoryParameters, InMemoryStaffAuth, NOW } from '@test/fakes';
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

function parameters() {
  return new InMemoryParameters({
    asOf: '2026-12-03',
    items: [
      businessParameter({
        key: 'CIRCLE_DURATION_OPTIONS',
        group: 'entry_gate',
        type: 'list',
        unit: 'turnos',
        value: '4,6,8,10,12',
      }),
      businessParameter({
        key: 'CIRCLE_TURNS_MIN',
        group: 'entry_gate',
        value: null,
        unit: 'turnos',
        source: 'unset',
      }),
      businessParameter({
        key: 'ADMIN_FEE_BPS',
        group: 'frozen_on_accept',
        value: '1200',
        source: 'version',
        version: {
          effectiveFrom: '2026-12-01',
          proposedBy: 'riesgo@ayni.local',
          approvedBy: 'super@ayni.local',
          reason: 'Ajuste aprobado por el comité de riesgo',
          publishedAt: NOW,
        },
      }),
      businessParameter({
        key: 'CIRCLE_INSTALLMENT_DUE_DAY',
        group: 'read_at_runtime',
        domain: 'operational',
        unit: 'día del mes',
        value: '1',
        // Nadie lo cambia en caliente: por eso se enseña su motivo y no «lo lleva tal dominio».
        configurable: false,
        editable: false,
        note: 'Sin congelar: movería vencimientos ya comunicados y firmados',
      }),
    ],
  });
}

describe('parámetros de negocio (COPAYNI-134)', () => {
  it('agrupa por retroactividad y explica a quién alcanza cada grupo', async () => {
    renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: parameters() });

    const gate = await screen.findByRole('table', { name: 'Puerta de entrada' });
    expect(within(gate).getByText('CIRCLE_DURATION_OPTIONS')).toBeInTheDocument();
    expect(screen.getByText(/Solo gobierna uniones y juntas nuevas/)).toBeInTheDocument();

    const frozen = screen.getByRole('table', { name: 'Se congela al aceptar' });
    expect(within(frozen).getByText('ADMIN_FEE_BPS')).toBeInTheDocument();
    expect(screen.getByText(/Un cambio solo alcanza a quien acepte después/)).toBeInTheDocument();

    const runtime = screen.getByRole('table', { name: 'Lo relee el motor' });
    expect(within(runtime).getByText('CIRCLE_INSTALLMENT_DUE_DAY')).toBeInTheDocument();
  });

  it('distingue un valor decidido aquí de uno que viene del despliegue', async () => {
    renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: parameters() });

    const frozen = await screen.findByRole('table', { name: 'Se congela al aceptar' });
    const row = within(frozen).getByRole('row', { name: /ADMIN_FEE_BPS/ });
    expect(within(row).getByText('Versión publicada')).toBeInTheDocument();
    expect(within(row).getByText(/Rige desde/)).toBeInTheDocument();
    expect(within(row).getByText(/super@ayni\.local/)).toBeInTheDocument();
    expect(within(row).getByText('Ajuste aprobado por el comité de riesgo')).toBeInTheDocument();

    const gate = screen.getByRole('table', { name: 'Puerta de entrada' });
    const fromDeploy = within(gate).getByRole('row', { name: /CIRCLE_DURATION_OPTIONS/ });
    expect(within(fromDeploy).getByText('Del despliegue')).toBeInTheDocument();
  });

  it('dice cuáles no se pueden cambiar y por qué, en lugar de esconderlos', async () => {
    renderApp({ path: '/parameters', auth: signedIn(['operations']), parameters: parameters() });

    const runtime = await screen.findByRole('table', { name: 'Lo relee el motor' });
    const row = within(runtime).getByRole('row', { name: /CIRCLE_INSTALLMENT_DUE_DAY/ });
    expect(within(row).getByText('No')).toBeInTheDocument();
    expect(
      within(row).getByText(/movería vencimientos ya comunicados y firmados/),
    ).toBeInTheDocument();
  });

  it('un parámetro que nadie configuró se muestra como tal', async () => {
    renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: parameters() });

    const gate = await screen.findByRole('table', { name: 'Puerta de entrada' });
    const row = within(gate).getByRole('row', { name: /CIRCLE_TURNS_MIN/ });
    expect(within(row).getByText('sin configurar')).toBeInTheDocument();
    expect(within(row).getByText('Sin configurar')).toBeInTheDocument();
  });

  it('pide el catálogo una sola vez, no una por fila', async () => {
    const repository = parameters();
    renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: repository });

    await screen.findByRole('table', { name: 'Puerta de entrada' });

    expect(repository.requests).toBe(1);
  });

  it('soporte no ve los parámetros ni su enlace en el menú', async () => {
    const repository = parameters();
    renderApp({ path: '/parameters', auth: signedIn(['support']), parameters: repository });

    expect(await screen.findByText('Tu rol no tiene acceso a esta sección')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Parámetros' })).not.toBeInTheDocument();
    // Y no se pide el catálogo: la pantalla no llega a montarse.
    expect(repository.requests).toBe(0);
  });

  it('finanzas y operaciones ven el enlace en el menú', async () => {
    renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: parameters() });

    expect(await screen.findByRole('link', { name: 'Parámetros' })).toBeInTheDocument();
  });
});
