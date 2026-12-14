import './support/originate-gate';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { createTestApp } from '@test/support/create-test-app';

/**
 * La puerta para abrir una junta sobre HTTP (COPAYNI-153), con los umbrales decididos por el PO.
 *
 * Es el único archivo que la enciende: `test/setup-env.ts` la deja en cero porque una cuenta
 * recién registrada no tiene historial y, con la puerta puesta, ninguna otra e2e podría crear el
 * círculo que necesita para probar lo suyo.
 *
 * Lo que aquí se comprueba y no se puede comprobar en una unitaria es el contrato: el código, el
 * estado y los detalles que la app necesita para escribir «te faltan N cuotas», y que unirse a una
 * junta existente no pasa por esta puerta.
 */
describe('POST /v1/circles/join con intent=originate (COPAYNI-153)', () => {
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

  // Un payout propio, para no cruzarse con los círculos de las demás pruebas.
  const CIRCLE = { circleId: null, payoutAmount: 7_850_000, months: 10, position: 3 };

  it('una cuenta sin historial no puede originar, y el error dice cuánto falta', async () => {
    const token = await signIn();

    await join(token, { ...CIRCLE, intent: 'originate' })
      .expect(422)
      .expect(({ body }) => {
        expect(body.error.code).toBe('ORIGINATE_NOT_ALLOWED');
        expect(body.error.details).toEqual({
          reason: 'payment_history_required',
          required: '6',
          current: '0',
        });
      });
  });

  it('nada queda escrito cuando la puerta rechaza', async () => {
    const token = await signIn();

    await join(token, { ...CIRCLE, payoutAmount: 7_900_000, intent: 'originate' }).expect(422);

    const [row] = await app
      .get(DataSource)
      .query<{ total: string }[]>(
        'SELECT count(*) AS total FROM circles WHERE payout_amount = $1',
        [7_900_000],
      );
    expect(row?.total).toBe('0');
  });

  it('unirse a una junta que existe no pasa por la puerta', async () => {
    /*
     * La distinción que trajo COPAYNI-152 y que esta puerta hace valer: originar es un acto con
     * permiso, unirse no. Sin ella, exigir historial para abrir juntas habría dejado sin poder
     * entrar a quien todavía no tiene ninguno, que es justo a quien el producto quiere captar.
     */
    const anfitriona = await signIn();
    const circleId = randomUUID();
    await app.get(DataSource).query(
      `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state)
         VALUES ($1, 7950000, 'PEN', 10, 'monthly',
                 (date_trunc('month', now()) + INTERVAL '1 month')::date, 'collecting')`,
      [circleId],
    );

    const joined = await join(anfitriona, {
      ...CIRCLE,
      payoutAmount: 7_950_000,
      circleId,
      intent: 'join',
    });

    expect(joined.status).toBe(201);
    expect(joined.body.data.circleId).toBe(circleId);
  });

  it('la app puede preguntar antes de empezar el flujo, y recibe las mismas cifras (COPAYNI-154)', async () => {
    /*
     * El contrato que evita el recorrido en balde: sin esto, la única forma de enterarse de que
     * no se puede abrir una junta es elegir monto, duración y turno y recibir el 422 al final.
     * Las cifras son las mismas que las de ese 422 —la primera prueba de este archivo— porque
     * salen del mismo `originatorGap`.
     */
    const token = await signIn();

    const permission = await request(app.getHttpServer())
      .get('/v1/circles/origination')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(permission.body.data).toEqual({
      public: {
        allowed: false,
        notAllowedReason: 'payment_history_required',
        required: 6,
        current: 0,
      },
      private: {
        allowed: false,
        notAllowedReason: 'payment_history_required',
        required: 6,
        current: 0,
      },
    });
  });

  it('sin token no se responde el permiso', async () => {
    // Es el historial de una persona: el motivo y sus cifras dicen cuántas cuotas ha pagado.
    await request(app.getHttpServer()).get('/v1/circles/origination').expect(401);
  });

  it('el camino sin intención declarada sigue abriendo juntas (COPAYNI-152)', async () => {
    // Deliberado: los clientes publicados no saben pedir `originate` ni mostrar este error.
    const token = await signIn();

    const created = await join(token, { ...CIRCLE, payoutAmount: 8_050_000 }).expect(201);

    const [row] = await app
      .get(DataSource)
      .query<{ originated_by: string | null }[]>(
        'SELECT originated_by FROM circles WHERE id = $1',
        [created.body.data.circleId],
      );
    expect(row?.originated_by).toBeNull();
  });
});
