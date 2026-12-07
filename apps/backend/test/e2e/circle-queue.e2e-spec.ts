import './support/origination-queue';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { createTestApp } from '@test/support/create-test-app';

/**
 * La cola de una cesta sobre HTTP (COPAYNI-157): la junta nace con todos sus integrantes.
 *
 * Lo que se comprueba aquí y no en las pruebas de unidad es el contrato completo: que mientras la
 * cola espera **no existe ninguna junta** en la base, que el último en apuntarse recibe la junta
 * recién nacida con su identificador, y que los dos modos son excluyentes —con la cola encendida,
 * abrir una junta por `POST /circles/join` responde un conflicto que dice dónde ir—.
 *
 * La cesta es propia de este archivo: 6.600.000 en 6 turnos. La suite corre los archivos en
 * paralelo contra la misma base y los índices de la cola son por cesta, así que una espera
 * sembrada en una cesta corriente haría fallar a otro archivo según el orden.
 */
describe('Cola de originación: POST /v1/circles/queue (COPAYNI-157)', () => {
  let app: NestExpressApplication;

  const TURNS = 6;
  /** Múltiplo de 50.000 (el salto del slider) y divisible entre 6: cuota base de 1.100.000. */
  const PAYOUT = 6_600_000;

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
  });

  afterAll(() => app.close());

  beforeEach(async () => {
    // Solo la cesta de este archivo: cada prueba parte de una cola vacía y sin su junta.
    const dataSource = app.get(DataSource);
    await dataSource.query('DELETE FROM circle_queue_entries WHERE payout_amount = $1', [PAYOUT]);
    await dataSource.query(
      `DELETE FROM circle_memberships m
         WHERE EXISTS (SELECT 1 FROM circles c WHERE c.id = m.circle_id AND c.payout_amount = $1)`,
      [PAYOUT],
    );
    await dataSource.query('DELETE FROM circles WHERE payout_amount = $1', [PAYOUT]);
  });

  /** Una cuenta nueva con método de cobro: lo que la elegibilidad pide para unirse. */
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

  const enqueue = (token: string, position: number, idempotencyKey = randomUUID()) =>
    request(app.getHttpServer())
      .post('/v1/circles/queue')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ payoutAmount: PAYOUT, months: TURNS, position, termsVersion: '2026-11' });

  const circleCount = async (): Promise<string> => {
    const [row] = await app
      .get(DataSource)
      .query<{ count: string }[]>(
        'SELECT count(*) AS count FROM circles WHERE payout_amount = $1',
        [PAYOUT],
      );
    return row!.count;
  };

  it('la configuración declara el modo y abrir una junta al instante responde dónde ir', async () => {
    const token = await signIn();

    await request(app.getHttpServer())
      .get('/v1/circles/join-config')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.data.originationMode).toBe('queue'));

    // Los dos modos son excluyentes: si se pudiera abrir una junta al instante, la gente de una
    // misma cesta se repartiría entre una junta a medio llenar y una cola.
    await request(app.getHttpServer())
      .post('/v1/circles/join')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        circleId: null,
        payoutAmount: PAYOUT,
        months: TURNS,
        position: 2,
        termsVersion: '2026-11',
      })
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('CIRCLE_QUEUE_REQUIRED'));
  });

  it('apuntarse dice cuánto falta y no crea ninguna junta', async () => {
    const token = await signIn();
    const key = randomUUID();

    const response = await enqueue(token, 3, key).expect(201);

    expect(response.body.data).toMatchObject({
      status: 'waiting',
      circleId: null,
      position: 3,
      missing: TURNS - 1,
      availablePositions: [1, 2, 4, 5, 6],
      indicative: true,
      created: true,
      payout: { amount: PAYOUT, currency: 'PEN' },
      turns: TURNS,
    });
    expect(await circleCount()).toBe('0');

    // El reintento con la misma clave responde la misma espera, con 200.
    const retry = await enqueue(token, 3, key).expect(200);
    expect(retry.body.data).toMatchObject({ status: 'waiting', position: 3, created: false });

    // Y la cola propia se puede consultar mientras se espera.
    await request(app.getHttpServer())
      .get('/v1/circles/queue/mine')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ position: 3, missing: TURNS - 1 }));
  });

  it('un turno que ya espera otra persona responde SLOT_TAKEN', async () => {
    await enqueue(await signIn(), 4).expect(201);

    await enqueue(await signIn(), 4)
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('SLOT_TAKEN'));
  });

  it('salir de la cola devuelve el turno a la cesta', async () => {
    const token = await signIn();
    await enqueue(token, 2).expect(201);

    await request(app.getHttpServer())
      .delete('/v1/circles/queue/mine')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    await request(app.getHttpServer())
      .get('/v1/circles/queue/mine')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.data).toBeNull());
    // El turno vuelve a estar libre para otra persona.
    const next = await enqueue(await signIn(), 2).expect(201);
    expect(next.body.data.availablePositions).toEqual([1, 3, 4, 5, 6]);
  });

  it('la junta nace con todos sus integrantes cuando la cola se completa', async () => {
    const tokens: string[] = [];
    for (let position = 1; position <= TURNS; position += 1) tokens.push(await signIn());

    for (let position = 1; position < TURNS; position += 1) {
      const response = await enqueue(tokens[position - 1]!, position).expect(201);
      expect(response.body.data).toMatchObject({ status: 'waiting', circleId: null });
    }
    // Hasta aquí, cinco personas esperando y ninguna junta.
    expect(await circleCount()).toBe('0');

    const last = await enqueue(tokens[TURNS - 1]!, TURNS).expect(201);

    expect(last.body.data).toMatchObject({
      status: 'born',
      missing: 0,
      indicative: false,
      position: TURNS,
    });
    expect(last.body.data.circleId).not.toBeNull();
    expect(await circleCount()).toBe('1');

    const [row] = await app
      .get(DataSource)
      .query<{ count: string }[]>(
        'SELECT count(*) AS count FROM circle_memberships WHERE circle_id = $1',
        [last.body.data.circleId],
      );
    expect(row?.count).toBe(String(TURNS));

    // Y quien esperaba ya no tiene cola: lo que tiene es una junta.
    await request(app.getHttpServer())
      .get('/v1/circles/queue/mine')
      .set('Authorization', `Bearer ${tokens[0]!}`)
      .expect(200)
      .expect(({ body }) => expect(body.data).toBeNull());
    await request(app.getHttpServer())
      .get('/v1/me/circles')
      .query({ status: 'active' })
      .set('Authorization', `Bearer ${tokens[0]!}`)
      .expect(200)
      .expect(({ body }) =>
        expect(body.data.items[0]).toMatchObject({
          circleId: last.body.data.circleId,
          position: 1,
        }),
      );
  });
});
