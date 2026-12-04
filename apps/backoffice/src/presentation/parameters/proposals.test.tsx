import { screen, within } from '@testing-library/react';

import type { StaffRole } from '@/domain/staff/Staff';
import {
  businessParameter,
  InMemoryParameters,
  InMemoryStaffAuth,
  NOW,
  parameterProposal,
} from '@test/fakes';
import { renderApp } from '@test/renderApp';

const STAFF_ID = 'dev:finanzas@ayni.local';

function signedIn(roles: StaffRole[], staffId = STAFF_ID) {
  const auth = new InMemoryStaffAuth();
  auth.staff = { staffId, email: 'finanzas@ayni.local', roles, authenticatedAt: NOW };
  return auth;
}

function parameters() {
  return new InMemoryParameters({
    asOf: '2026-12-04',
    items: [
      businessParameter({
        key: 'RECOMMENDED_CIRCLES_LIMIT',
        group: 'entry_gate',
        unit: 'juntas',
        value: '5',
      }),
      businessParameter({
        key: 'ADMIN_FEE_BPS',
        group: 'frozen_on_accept',
        value: '1200',
      }),
      businessParameter({
        key: 'CIRCLE_INSTALLMENT_DUE_DAY',
        group: 'read_at_runtime',
        value: '1',
        editable: false,
        note: 'Sin congelar: movería vencimientos ya comunicados',
      }),
    ],
  });
}

describe('proponer y decidir un cambio de parámetro (COPAYNI-136 y 137)', () => {
  it('propone con valor, vigencia y motivo, y la vista previa se pide antes de enviar', async () => {
    const repository = parameters();
    repository.previewResult = {
      impact: {
        group: 'entry_gate',
        reached: 0,
        outOf: 0,
        explanation: 'Nada en curso lo consulta.',
        removed: [],
        added: [],
      },
      violations: [],
    };
    const { user } = renderApp({
      path: '/parameters',
      auth: signedIn(['finance']),
      parameters: repository,
    });

    const gate = await screen.findByRole('table', { name: 'Puerta de entrada' });
    const row = within(gate).getByRole('row', { name: /RECOMMENDED_CIRCLES_LIMIT/ });
    await user.click(within(row).getByRole('button', { name: 'Proponer cambio' }));

    // El valor actual se muestra al lado del propuesto: el error que esto evita es escribir un
    // número creyendo que el de ahora era otro.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Valor actual')).toBeInTheDocument();

    const value = within(dialog).getByLabelText('Valor propuesto');
    await user.clear(value);
    await user.type(value, '7');
    await user.click(within(dialog).getByRole('button', { name: 'Ver impacto' }));

    expect(await within(dialog).findByLabelText('Impacto')).toHaveTextContent(
      /Nada en curso lo consulta/,
    );
    expect(repository.previewed).toEqual([
      { parameterKey: 'RECOMMENDED_CIRCLES_LIMIT', value: '7' },
    ]);

    await user.type(within(dialog).getByLabelText('Rige desde'), '2027-01-15');
    await user.type(
      within(dialog).getByLabelText('Motivo'),
      'Ajuste acordado con riesgo en el comité',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Enviar propuesta' }));

    expect(repository.proposed).toEqual([
      {
        parameterKey: 'RECOMMENDED_CIRCLES_LIMIT',
        value: '7',
        effectiveFrom: '2027-01-15',
        reason: 'Ajuste acordado con riesgo en el comité',
      },
    ]);
  });

  it('un invariante incumplido se muestra y bloquea el envío', async () => {
    const repository = parameters();
    repository.previewResult = {
      impact: {
        group: 'entry_gate',
        reached: 0,
        outOf: 0,
        explanation: 'Nada en curso lo consulta.',
        removed: [],
        added: [],
      },
      violations: [
        {
          invariant: 'RECOMMENDED_CIRCLES_LIMIT debe estar entre 1 y 20',
          keys: ['RECOMMENDED_CIRCLES_LIMIT'],
        },
      ],
    };
    const { user } = renderApp({
      path: '/parameters',
      auth: signedIn(['finance']),
      parameters: repository,
    });

    const gate = await screen.findByRole('table', { name: 'Puerta de entrada' });
    const row = within(gate).getByRole('row', { name: /RECOMMENDED_CIRCLES_LIMIT/ });
    await user.click(within(row).getByRole('button', { name: 'Proponer cambio' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Ver impacto' }));

    expect(
      await within(dialog).findByText('RECOMMENDED_CIRCLES_LIMIT debe estar entre 1 y 20'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Enviar propuesta' })).toBeDisabled();
    expect(repository.proposed).toEqual([]);
  });

  it('un parámetro no editable no ofrece proponer', async () => {
    renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: parameters() });

    const runtime = await screen.findByRole('table', { name: 'Lo relee el motor' });
    const row = within(runtime).getByRole('row', { name: /CIRCLE_INSTALLMENT_DUE_DAY/ });
    expect(within(row).queryByRole('button', { name: 'Proponer cambio' })).not.toBeInTheDocument();
  });

  it('no ofrece proponer lo que esta persona no lleva (copayni-141)', async () => {
    /*
     * `editable` lo calcula el backend contra los roles de quien pregunta, así que la pantalla no
     * vuelve a decidirlo: si llega en false, o nadie puede cambiarlo o esta persona no lleva su
     * dominio. En los dos casos no hay botón, y la columna explica cuál de los dos es.
     */
    const repository = parameters();
    repository.result = {
      ...repository.result,
      items: repository.result.items.map((item) => ({ ...item, editable: false })),
    };
    renderApp({ path: '/parameters', auth: signedIn(['operations']), parameters: repository });

    const gate = await screen.findByRole('table', { name: 'Puerta de entrada' });
    expect(within(gate).queryByRole('button', { name: 'Proponer cambio' })).not.toBeInTheDocument();
    expect(within(gate).getByText(/Lo lleva/)).toBeInTheDocument();
  });

  describe('decidir', () => {
    const withPending = (overrides = {}) => {
      const repository = parameters();
      repository.pending = [
        parameterProposal({
          parameterKey: 'RECOMMENDED_CIRCLES_LIMIT',
          proposedBy: { staffId: 'dev:otra@ayni.local', email: 'otra@ayni.local' },
          ...overrides,
        }),
      ];
      return repository;
    };

    it('aprobar publica la versión', async () => {
      const repository = withPending();
      const { user } = renderApp({
        path: '/parameters',
        auth: signedIn(['finance']),
        parameters: repository,
      });

      const list = await screen.findByRole('list', { name: 'Propuestas pendientes' });
      await user.click(within(list).getByRole('button', { name: 'Aprobar y publicar' }));

      expect(repository.decided).toEqual([
        { id: '00000000-0000-4000-d000-000000000001', action: 'approve' },
      ]);
    });

    it('rechazar exige motivo y lo envía', async () => {
      const repository = withPending();
      const { user } = renderApp({
        path: '/parameters',
        auth: signedIn(['finance']),
        parameters: repository,
      });

      const list = await screen.findByRole('list', { name: 'Propuestas pendientes' });
      await user.click(within(list).getByRole('button', { name: 'Rechazar' }));
      await user.type(
        within(list).getByLabelText('Motivo del rechazo'),
        'Riesgo pide esperar al cierre',
      );
      await user.click(within(list).getByRole('button', { name: 'Confirmar rechazo' }));

      expect(repository.decided).toEqual([
        {
          id: '00000000-0000-4000-d000-000000000001',
          action: 'reject',
          reason: 'Riesgo pide esperar al cierre',
        },
      ]);
    });

    it('quien la propuso no puede decidirla, y se le explica', async () => {
      const repository = withPending({
        proposedBy: { staffId: STAFF_ID, email: 'finanzas@ayni.local' },
      });
      renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: repository });

      const list = await screen.findByRole('list', { name: 'Propuestas pendientes' });
      expect(within(list).getByText(/La propuso usted/)).toBeInTheDocument();
      expect(
        within(list).queryByRole('button', { name: 'Aprobar y publicar' }),
      ).not.toBeInTheDocument();
    });

    /** Un parámetro de riesgo propuesto por otra persona. */
    const riskProposal = () => {
      const repository = parameters();
      repository.pending = [
        parameterProposal({
          parameterKey: 'ADMIN_FEE_BPS',
          proposedBy: { staffId: 'dev:otra@ayni.local', email: 'otra@ayni.local' },
        }),
      ];
      return repository;
    };

    it('finanzas no decide un parámetro de riesgo: ese grupo exige super_admin', async () => {
      renderApp({ path: '/parameters', auth: signedIn(['finance']), parameters: riskProposal() });

      const list = await screen.findByRole('list', { name: 'Propuestas pendientes' });
      expect(within(list).getByText(/Su rol no decide este grupo/)).toBeInTheDocument();
      expect(
        within(list).queryByRole('button', { name: 'Aprobar y publicar' }),
      ).not.toBeInTheDocument();
    });

    it('super_admin sí decide un parámetro de riesgo', async () => {
      renderApp({
        path: '/parameters',
        auth: signedIn(['super_admin']),
        parameters: riskProposal(),
      });

      const list = await screen.findByRole('list', { name: 'Propuestas pendientes' });
      expect(within(list).getByRole('button', { name: 'Aprobar y publicar' })).toBeInTheDocument();
    });
  });

  it('el historial se pide al abrirlo y dice cuando nunca se publicó nada (COPAYNI-140)', async () => {
    const repository = parameters();
    repository.versions = [
      {
        kind: 'published',
        state: 'effective',
        effectiveFrom: '2026-12-01',
        value: '1100',
        proposedBy: 'riesgo@ayni.local',
        decidedBy: 'super@ayni.local',
        reason: 'Baja aprobada por el comité',
        rejectionReason: null,
        at: NOW,
      },
      {
        kind: 'published',
        state: 'scheduled',
        effectiveFrom: '2027-03-01',
        value: '900',
        proposedBy: 'riesgo@ayni.local',
        decidedBy: 'super@ayni.local',
        reason: 'Baja gradual acordada',
        rejectionReason: null,
        at: NOW,
      },
      {
        kind: 'rejected',
        state: 'rejected',
        effectiveFrom: '2027-02-01',
        value: '500',
        proposedBy: 'riesgo@ayni.local',
        decidedBy: 'super@ayni.local',
        reason: 'Baja más agresiva',
        rejectionReason: 'Riesgo pide esperar al cierre',
        at: NOW,
      },
    ];
    const { user } = renderApp({
      path: '/parameters',
      auth: signedIn(['finance']),
      parameters: repository,
    });

    const frozen = await screen.findByRole('table', { name: 'Se congela al aceptar' });
    const row = within(frozen).getByRole('row', { name: /ADMIN_FEE_BPS/ });
    await user.click(within(row).getByRole('button', { name: 'Historial' }));

    const history = await screen.findByRole('list', { name: 'Historial de ADMIN_FEE_BPS' });
    expect(history).toHaveTextContent('1100');
    expect(history).toHaveTextContent('riesgo@ayni.local');
    expect(history).toHaveTextContent('Baja aprobada por el comité');
    // Lo que importa: una futura no se lee como vigente, y la rechazada trae su motivo.
    expect(history).toHaveTextContent('Rige hoy');
    expect(history).toHaveTextContent('Pendiente de entrar');
    expect(history).toHaveTextContent('Rechazada: Riesgo pide esperar al cierre');
  });
});
