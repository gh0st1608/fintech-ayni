import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { createTestApp, VALID_TOKEN } from '@test/support/create-test-app';
import { seededPrice } from '@test/support/seed-membership-price';

/**
 * `GET /v1/circles/alternatives`: juntas abiertas del mismo monto en otra duración (COPAYNI-155).
 *
 * Lo que se comprueba aquí y no en la unitaria es el **contrato**: que cada alternativa llega con
 * la cuota de **su** duración y con cuántos integrantes le faltan, y que el orden de la lista es
 * ese y no el de la tabla. Sin la cuota propia la pantalla mostraría la de la duración pedida, que
 * es justamente la que no existe.
 *
 * Las juntas que siembra este archivo viven en una **banda de pozos que ningún otro e2e usa**
 * (5.400.000 a 6.000.000, cuando el resto se mueve por debajo de 4.500.000 o por encima de
 * 7.800.000). La suite corre los archivos en paralelo contra la misma base, así que una junta
 * sembrada aquí con un pozo corriente sería candidata de otro archivo y lo haría fallar según el
 * orden.
 */
interface Alternative {
  circleId: string;
  missingMembers: number;
}

describe('GET /v1/circles/alternatives (COPAYNI-155)', () => {
  let app: NestExpressApplication;

  /** Múltiplo de 150.000: cae en el salto del slider y reparte exacto en 6, 10 y 12. */
  const POZO = 5_400_000;
  /** La banda propia de este archivo, que se limpia entre pruebas. */
  const BANDA = { min: 5_400_000, max: 6_000_000 };

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(() => app.close());

  /*
   * Cada prueba parte sin juntas en la banda: una alternativa sembrada por la anterior seguiría
   * saliendo en la siguiente, y el archivo solo pasaría en un orden.
   */
  beforeEach(async () => {
    const db = app.get(DataSource);
    await db.query(
      `DELETE FROM circle_memberships WHERE circle_id IN
         (SELECT id FROM circles WHERE payout_amount BETWEEN $1 AND $2)`,
      [BANDA.min, BANDA.max],
    );
    await db.query('DELETE FROM circles WHERE payout_amount BETWEEN $1 AND $2', [
      BANDA.min,
      BANDA.max,
    ]);
  });

  /** Se pide la duración de 6, que es la que no tiene ninguna junta abierta. */
  const get = (months = 6) =>
    request(app.getHttpServer())
      .get('/v1/circles/alternatives')
      .query({ payoutAmount: POZO, months })
      .set('Authorization', `Bearer ${VALID_TOKEN}`);

  /**
   * Una junta abierta con esa duración y `taken` puestos ocupados por otras personas, lejos en el
   * futuro para que siga admitiendo miembros.
   */
  const seedCircle = async (turns: number, taken: number, startsOn: string): Promise<string> => {
    const db = app.get(DataSource);
    const circleId = randomUUID();
    await db.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on)
       VALUES ($1, $2, 'PEN', $3, $4)`,
      [circleId, POZO, turns, startsOn],
    );
    for (let position = 1; position <= taken; position += 1) {
      // Cada puesto, su persona: una sola ocupa un solo turno, y la membresía referencia al
      // usuario. Son vecinos cualesquiera, no quien consulta.
      const userId = randomUUID();
      await db.query(
        `INSERT INTO users (id, email, status, first_name, last_name)
         VALUES ($1, $2, 'active', 'Vecino', 'Quispe')`,
        [userId, `${userId}@mail.com`],
      );
      await db.query(
        `INSERT INTO circle_memberships (circle_id, user_id, position, idempotency_key, price)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          circleId,
          userId,
          position,
          `${circleId}-${position}`,
          // El precio que escribiría una unión real (COPAYNI-131): la columna es NOT NULL y leer
          // una membresía sin precio rechaza el círculo entero.
          await seededPrice(app, { payout: POZO, turns, position }),
        ],
      );
    }
    return circleId;
  };

  it('ofrece la junta de otra duración con su propia cuota y lo que le falta', async () => {
    const circleId = await seedCircle(12, 4, '2051-02-01');

    const response = await get().expect(200);

    expect(response.body.data.alternatives).toEqual([
      expect.objectContaining({
        circleId,
        turns: 12,
        months: 12,
        missingMembers: 8,
        payout: { amount: POZO, currency: 'PEN' },
        // 5.400.000 en 12 turnos son 450.000, no los 900.000 de los 6 que se pidieron.
        baseInstallment: { amount: 450_000, currency: 'PEN' },
        cadence: 'monthly',
      }),
    ]);
  });

  it('las ordena por los integrantes que les faltan, no por antigüedad', async () => {
    // La de 10 se siembra primero y le faltan más: por antigüedad saldría ella delante.
    await seedCircle(10, 2, '2052-02-01');
    const casiLlena = await seedCircle(12, 10, '2052-03-01');

    const response = await get().expect(200);

    const alternatives: Alternative[] = response.body.data.alternatives;
    expect(
      alternatives.map(({ circleId, missingMembers }) => [
        circleId === casiLlena ? 'casi-llena' : 'otra',
        missingMembers,
      ]),
    ).toEqual([
      ['casi-llena', 2],
      ['otra', 8],
    ]);
  });

  it('no devuelve la duración que se pidió, que es la que el emparejamiento ya ofrece', async () => {
    await seedCircle(6, 1, '2053-02-01');

    const response = await get().expect(200);

    expect(response.body.data.alternatives).toEqual([]);
  });

  it('sin ninguna junta compatible responde la lista vacía', async () => {
    const response = await get().expect(200);

    expect(response.body.data.alternatives).toEqual([]);
  });

  it('un payout fuera del salto del slider se rechaza como en el resto del flujo', async () => {
    await request(app.getHttpServer())
      .get('/v1/circles/alternatives')
      .query({ payoutAmount: POZO + 1, months: 6 })
      .set('Authorization', `Bearer ${VALID_TOKEN}`)
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('PAYOUT_NOT_ALLOWED'));
  });

  it('sin token no responde', async () => {
    await request(app.getHttpServer())
      .get('/v1/circles/alternatives')
      .query({ payoutAmount: POZO, months: 6 })
      .expect(401);
  });
});
