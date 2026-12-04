import './support/dev-staff-auth';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

import { PARAMETER_CATALOG } from '@src/modules/parameters/domain/catalog';
import { type StaffRole } from '@src/shared/application/ports/staff-authenticator.port';
import { createTestApp } from '@test/support/create-test-app';

interface ParameterItem {
  key: string;
  group: string;
  type: string;
  unit: string | null;
  editable: boolean;
  note: string | null;
  value: string | null;
  source: 'version' | 'environment' | 'unset';
  version: { effectiveFrom: string; reason: string } | null;
}

/**
 * Lectura de los parámetros de negocio en el back-office (COPAYNI-134).
 *
 * Lo que importa comprobar de punta a punta: que la pantalla puede distinguir de dónde sale cada
 * valor, y que el rol decide quién lo ve.
 */
describe('API del back-office: parámetros de negocio', () => {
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

  const list = async (roles: StaffRole[]) => {
    const token = await staff(roles);
    const response = await http()
      .get('/admin/v1/parameters')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return response.body.data as { items: ParameterItem[]; asOf: string };
  };

  it('devuelve el catálogo completo, con su grupo y de dónde sale cada valor', async () => {
    const { items, asOf } = await list(['finance']);

    expect(items).toHaveLength(PARAMETER_CATALOG.length);
    expect(asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Sin versiones publicadas, todo valor vigente viene del entorno (COPAYNI-133).
    expect(items.every(({ source }) => source !== 'version')).toBe(true);
    expect(items.every(({ version }) => version === null)).toBe(true);

    const lateFee = items.find(({ key }) => key === 'LATE_FEE_BPS');
    expect(lateFee).toMatchObject({
      group: 'read_at_runtime',
      type: 'integer',
      unit: 'bps',
      editable: true,
      source: 'environment',
      value: expect.any(String),
    });
  });

  it('informa de los parámetros que nadie configuró en lugar de romper la lista', async () => {
    // El rango de turnos es opcional y está apagado a propósito (decisión del PO del 2026-12-02):
    // con las once duraciones salían 141 cestas de emparejamiento en vez de 81.
    const { items } = await list(['operations']);

    const range = items.filter(
      ({ key }) => key === 'CIRCLE_TURNS_MIN' || key === 'CIRCLE_TURNS_MAX',
    );
    expect(range).toHaveLength(2);
    expect(range.every(({ source }) => source === 'unset')).toBe(true);
    expect(range.every(({ value }) => value === null)).toBe(true);
  });

  it('marca como no editable lo que no se puede cambiar en caliente, con su motivo', async () => {
    const { items } = await list(['finance']);
    const byKey = new Map(items.map((item) => [item.key, item]));

    // Grupo B sin congelar: cambiarlos alcanzaría a lo que ya está en marcha (COPAYNI-133).
    for (const key of [
      'CIRCLE_INSTALLMENT_DUE_DAY',
      'CIRCLE_START_APPROVAL_DAYS',
      'AGREEMENT_SIGNATURE_TTL_HOURS',
    ]) {
      expect(byKey.get(key)).toMatchObject({ editable: false, note: expect.any(String) });
    }
    // Y la mora, que COPAYNI-130 sí congeló, queda abierta.
    expect(byKey.get('LATE_FEE_BPS')?.editable).toBe(true);
  });

  it('no incluye OTP, base de datos, JWT ni CORS: no son reglas de negocio', async () => {
    const { items } = await list(['super_admin']);
    const keys = new Set(items.map(({ key }) => key));

    for (const key of ['OTP_PEPPER', 'DB_PASSWORD', 'JWT_PRIVATE_KEY', 'CORS_ALLOWED_ORIGINS']) {
      expect(keys.has(key)).toBe(false);
    }
  });

  it('soporte no consulta los parámetros, y sin token tampoco', async () => {
    const token = await staff(['support']);
    await http().get('/admin/v1/parameters').set('Authorization', `Bearer ${token}`).expect(403);
    await http().get('/admin/v1/parameters').expect(401);
  });
});
