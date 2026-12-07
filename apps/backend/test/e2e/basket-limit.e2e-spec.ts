import './support/basket-limit';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { createTestApp } from '@test/support/create-test-app';

/**
 * El tope de juntas abiertas por cesta sobre HTTP (COPAYNI-156).
 *
 * Lo que aquí se comprueba y no se puede comprobar en una unitaria es el contrato: el código, el
 * estado y los detalles con los que la app escribe «ya abriste una junta con esas condiciones», y
 * que el rechazo no deja una segunda junta a medias en la base de datos.
 *
 * El camino de compatibilidad (sin `intent`) no pasa por el tope y no se prueba aquí: esas juntas
 * quedan con `originated_by` en NULL, así que no cuentan para nadie, y la cobertura de esa
 * decisión vive en la unitaria, donde el emparejamiento se puede gobernar. Sobre HTTP, una segunda
 * solicitud sin intención acabaría uniéndose a la junta que abrió la primera, que es lo que debe
 * pasar y no lo que esta prueba mira.
 *
 * La cesta es propia de este archivo —un pozo que nadie más usa— porque las e2e corren en paralelo
 * contra la misma base: lo que siembra una suite lo ve la siguiente.
 */
describe('POST /v1/circles/join con intent=originate y tope por cesta (COPAYNI-156)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
  });

  afterAll(() => app.close());

  async function signIn(): Promise<string> {
    const started = await request(app.getHttpServer())
      .post('/v1/auth/start')
      .send({ identifier: `${randomUUID()}@mail.com`, type: 'email' })
      .expect(200);
    const verified = await request(app.getHttpServer())
      .post('/v1/auth/verify')
      .send({ challengeId: started.body.data.challengeId, code: '1234' })
      .expect(200);
    const token: string = verified.body.data.accessToken;
    await request(app.getHttpServer())
      .put('/v1/me/payout-method')
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'bank_account' })
      .expect(200);
    return token;
  }

  const join = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/v1/circles/join')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ termsVersion: '2026-11', ...body });

  /** Turno 3: el 1 es el cobro más rápido y pide historial (COPAYNI-116). */
  const CESTA = { circleId: null, payoutAmount: 9_600_000, months: 10, position: 3 };

  const circlesOriginatedBy = async (userId: string): Promise<number> => {
    const [row] = await app
      .get(DataSource)
      .query<{ total: string }[]>(
        'SELECT count(*) AS total FROM circles WHERE originated_by::text = $1',
        [userId],
      );
    return Number(row?.total ?? 0);
  };

  const userIdOf = async (token: string): Promise<string> => {
    const me = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return me.body.data.id as string;
  };

  it('la segunda junta de la misma cesta se rechaza, y nada queda escrito', async () => {
    const ana = await signIn();
    const anaId = await userIdOf(ana);

    await join(ana, { ...CESTA, intent: 'originate' }).expect(201);

    await join(ana, { ...CESTA, intent: 'originate' })
      .expect(422)
      .expect(({ body }) => {
        expect(body.error.code).toBe('OPEN_CIRCLE_LIMIT_REACHED');
        expect(body.error.details).toEqual({ limit: '1', current: '1' });
      });

    expect(await circlesOriginatedBy(anaId)).toBe(1);
  });

  it('el tope es por cesta, no por persona: otra duración sí se puede abrir', async () => {
    const bea = await signIn();
    const beaId = await userIdOf(bea);

    await join(bea, { ...CESTA, intent: 'originate' }).expect(201);
    // Turno 6 de 12: con doce turnos el 3 cae en la franja de cobro rápido y pide confianza.
    await join(bea, { ...CESTA, months: 12, position: 6, intent: 'originate' }).expect(201);

    expect(await circlesOriginatedBy(beaId)).toBe(2);
  });
});
