import './support/dev-staff-auth';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

import { type StaffRole } from '@src/shared/application/ports/staff-authenticator.port';
import { createTestApp } from '@test/support/create-test-app';

/**
 * Proponer, decidir y publicar un cambio de parámetro (COPAYNI-136, 137, 140 y 141).
 *
 * De punta a punta porque lo que importa no es cada pieza sino el acto completo: una persona
 * propone, **otra** aprueba, y recién entonces el valor rige. Y porque las rejas que no se pueden
 * saltar —no aprobarse a sí mismo, una sola propuesta pendiente por parámetro— están en la base.
 */
describe('API del back-office: cambios de parámetros', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
  });

  afterAll(() => app.close());

  async function staff(roles: StaffRole[]): Promise<string> {
    const response = await http()
      .post('/admin/v1/dev/sessions')
      .send({ email: `${randomUUID()}@ayni.local`, roles })
      .expect(201);
    return response.body.data.accessToken as string;
  }

  /** Una fecha futura distinta por llamada: la unicidad es por parámetro y día de vigencia. */
  let day = 20;
  const futureDate = (): string => {
    day += 1;
    return `2027-06-${String(day).padStart(2, '0')}`;
  };

  const propose = (token: string, key: string, body: Record<string, unknown>) =>
    http()
      .post(`/admin/v1/parameters/${key}/proposals`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const REASON = 'Ajuste acordado con riesgo en el comité del lunes';

  it('propone, no cambia nada vigente, y otra persona lo aprueba y publica', async () => {
    const proposer = await staff(['finance']);
    const approver = await staff(['super_admin']);
    const effectiveFrom = futureDate();

    const created = await propose(proposer, 'RECOMMENDED_CIRCLES_LIMIT', {
      value: '7',
      effectiveFrom,
      reason: REASON,
    }).expect(201);
    expect(created.body.data.proposal).toMatchObject({
      parameterKey: 'RECOMMENDED_CIRCLES_LIMIT',
      value: '7',
      effectiveFrom,
      status: 'pending',
    });
    // Puerta de entrada: no alcanza a nada existente.
    expect(created.body.data.impact).toMatchObject({ group: 'entry_gate', reached: 0 });

    // Nada vigente cambió todavía.
    const before = await http()
      .get('/admin/v1/parameters')
      .set('Authorization', `Bearer ${approver}`)
      .expect(200);
    const limitBefore = (before.body.data.items as { key: string; source: string }[]).find(
      ({ key }) => key === 'RECOMMENDED_CIRCLES_LIMIT',
    );
    expect(limitBefore?.source).toBe('environment');

    const id = created.body.data.proposal.id as string;
    const approved = await http()
      .post(`/admin/v1/parameter-proposals/${id}/approve`)
      .set('Authorization', `Bearer ${approver}`)
      .expect(200);
    expect(approved.body.data).toMatchObject({ status: 'approved' });

    // Y queda en el historial, con quién lo propuso y quién lo aprobó (COPAYNI-140).
    const history = await http()
      .get('/admin/v1/parameters/RECOMMENDED_CIRCLES_LIMIT/versions')
      .set('Authorization', `Bearer ${approver}`)
      .expect(200);
    expect(history.body.data.items[0]).toMatchObject({
      value: '7',
      effectiveFrom,
      reason: REASON,
    });
    expect(history.body.data.items[0].proposedBy).not.toBe(history.body.data.items[0].approvedBy);
  });

  it('un invariante incumplido se rechaza nombrando la regla, y no se registra', async () => {
    const proposer = await staff(['finance']);

    const rejected = await propose(proposer, 'EXPULSION_REFUND_PENALTY_BPS', {
      value: '100',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(400);
    expect(rejected.body.error.message).toContain('500');

    const proposals = await http()
      .get('/admin/v1/parameter-proposals?status=pending')
      .set('Authorization', `Bearer ${proposer}`)
      .expect(200);
    const keys = (proposals.body.data.items as { parameterKey: string }[]).map(
      ({ parameterKey }) => parameterKey,
    );
    expect(keys).not.toContain('EXPULSION_REFUND_PENALTY_BPS');
  });

  it('la vigencia de hoy o anterior se rechaza, y el motivo es obligatorio', async () => {
    const proposer = await staff(['finance']);

    await propose(proposer, 'RECOMMENDED_CIRCLES_LIMIT', {
      value: '6',
      effectiveFrom: '2020-01-01',
      reason: REASON,
    }).expect(400);
    await propose(proposer, 'RECOMMENDED_CIRCLES_LIMIT', {
      value: '6',
      effectiveFrom: futureDate(),
      reason: 'corto',
    }).expect(400);
  });

  it('una segunda propuesta sobre el mismo parámetro se rechaza', async () => {
    const proposer = await staff(['finance']);
    await propose(proposer, 'JOIN_PAYOUT_STEP', {
      value: '100000',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(201);

    await propose(proposer, 'JOIN_PAYOUT_STEP', {
      value: '150000',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(409);
  });

  it('quien propone no puede aprobar su propia propuesta', async () => {
    const proposer = await staff(['super_admin']);
    const created = await propose(proposer, 'IDENTITY_MAX_REJECTED_ATTEMPTS', {
      value: '4',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(201);

    await http()
      .post(`/admin/v1/parameter-proposals/${created.body.data.proposal.id}/approve`)
      .set('Authorization', `Bearer ${proposer}`)
      .expect(409);
  });

  it('finanzas no decide un parámetro de riesgo: ese grupo exige super_admin (COPAYNI-141)', async () => {
    const proposer = await staff(['super_admin']);
    const financeApprover = await staff(['finance']);
    const created = await propose(proposer, 'SLOT_MAX_FEE_BPS', {
      value: '900',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(201);

    await http()
      .post(`/admin/v1/parameter-proposals/${created.body.data.proposal.id}/approve`)
      .set('Authorization', `Bearer ${financeApprover}`)
      .expect(403);
  });

  it('la vista previa informa el impacto y los invariantes, sin registrar nada', async () => {
    const proposer = await staff(['finance']);

    const ok = await http()
      .post('/admin/v1/parameters/CIRCLE_DURATION_OPTIONS/preview')
      .set('Authorization', `Bearer ${proposer}`)
      .send({ value: '6,12' })
      .expect(200);
    expect(ok.body.data.violations).toEqual([]);
    // Una lista dice qué entra y qué sale. El entorno de pruebas ofrece 6, 10 y 12, así que pasar
    // a 6 y 12 quita el 10 y no añade nada.
    expect(ok.body.data.impact).toMatchObject({ removed: ['10'], added: [] });

    const bad = await http()
      .post('/admin/v1/parameters/EXPULSION_REFUND_PENALTY_BPS/preview')
      .set('Authorization', `Bearer ${proposer}`)
      .send({ value: '1' })
      .expect(200);
    expect(bad.body.data.violations).not.toHaveLength(0);
    expect(bad.body.data.violations[0].keys).toEqual(['EXPULSION_REFUND_PENALTY_BPS']);
  });

  it('un parámetro no editable no admite propuesta', async () => {
    const proposer = await staff(['finance']);

    await propose(proposer, 'CIRCLE_INSTALLMENT_DUE_DAY', {
      value: '15',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(400);
  });

  it('operaciones consulta pero no propone', async () => {
    const operations = await staff(['operations']);

    await http()
      .get('/admin/v1/parameter-proposals')
      .set('Authorization', `Bearer ${operations}`)
      .expect(200);
    await propose(operations, 'RECOMMENDED_CIRCLES_LIMIT', {
      value: '8',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(403);
  });

  it('rechazar deja constancia del motivo y no publica nada', async () => {
    const proposer = await staff(['finance']);
    const approver = await staff(['super_admin']);
    const created = await propose(proposer, 'REFERRAL_MAX_REWARDED_INVITES', {
      value: '20',
      effectiveFrom: futureDate(),
      reason: REASON,
    }).expect(201);

    const rejected = await http()
      .post(`/admin/v1/parameter-proposals/${created.body.data.proposal.id}/reject`)
      .set('Authorization', `Bearer ${approver}`)
      .send({ reason: 'Riesgo pide esperar al cierre del trimestre' })
      .expect(200);
    expect(rejected.body.data).toMatchObject({
      status: 'rejected',
      decisionReason: 'Riesgo pide esperar al cierre del trimestre',
    });

    const history = await http()
      .get('/admin/v1/parameters/REFERRAL_MAX_REWARDED_INVITES/versions')
      .set('Authorization', `Bearer ${approver}`)
      .expect(200);
    expect(history.body.data.items).toEqual([]);
  });
});
