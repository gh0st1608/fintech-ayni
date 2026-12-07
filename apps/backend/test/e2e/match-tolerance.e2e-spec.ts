import './support/match-tolerance';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { createTestApp, VALID_TOKEN } from '@test/support/create-test-app';

/**
 * `GET /v1/circles/slots` dirige a la junta existente más cercana (COPAYNI-155).
 *
 * Lo que se comprueba aquí y no en las pruebas de unidad es el **contrato**: que `match` y
 * `requestedPayout` llegan al cliente. Sin ellos la respuesta de una junta cercana es
 * indistinguible de la de una exacta, y la app dibujaría un pozo que el usuario no pidió como si
 * lo hubiera pedido.
 *
 * Las juntas que siembra este archivo viven en una **banda de pozos que ningún otro e2e usa**
 * (de 10.200.000 arriba, cuando el máximo del resto es 9.500.000) y con 12 turnos. La suite corre
 * los archivos en paralelo contra la misma base, así que una junta sembrada aquí con un pozo
 * corriente sería candidata de otro archivo y lo haría fallar según el orden: pasó, y esta banda
 * es la corrección.
 */
describe('GET /v1/circles/slots con margen de pozo (COPAYNI-155)', () => {
  let app: NestExpressApplication;

  /** Pedido. Múltiplo de 150.000: tiene que caer en el salto del slider y dividirse en 12. */
  const PEDIDO = 10_500_000;
  /** La banda propia de este archivo, que se limpia entre pruebas. */
  const BANDA = { min: 10_000_000, max: 12_000_000 };

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(() => app.close());

  /*
   * Cada prueba parte sin juntas en la banda: la junta exacta que crea una seguiría siendo la
   * mejor candidata de la siguiente, y el archivo solo pasaría en un orden.
   */
  beforeEach(async () => {
    await app
      .get(DataSource)
      .query(`DELETE FROM circles WHERE payout_amount BETWEEN $1 AND $2`, [BANDA.min, BANDA.max]);
  });

  const get = (payoutAmount: number) =>
    request(app.getHttpServer())
      .get('/v1/circles/slots')
      .query({ payoutAmount, months: 12 })
      .set('Authorization', `Bearer ${VALID_TOKEN}`);

  /** Una junta vacía con ese pozo, lejos en el futuro para que siga admitiendo miembros. */
  const seedCircle = async (payoutAmount: number, startsOn: string): Promise<string> => {
    const circleId = randomUUID();
    await app.get(DataSource).query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on)
       VALUES ($1, $2, 'PEN', 12, $3)`,
      [circleId, payoutAmount, startsOn],
    );
    return circleId;
  };

  it('dirige a la junta cercana y dice que el pozo no es el pedido', async () => {
    // 1000 bps sobre 10.500.000 son 1.050.000: 10.200.000 está a 300.000, dentro de la franja.
    const circleId = await seedCircle(10_200_000, '2041-02-01');

    const response = await get(PEDIDO).expect(200);

    expect(response.body.data).toMatchObject({
      circleId,
      match: 'nearby',
      // Los términos son los de la junta ofrecida...
      payout: { amount: 10_200_000, currency: 'PEN' },
      // ...y el pozo pedido viaja aparte, para poder contrastarlos en pantalla.
      requestedPayout: { amount: PEDIDO, currency: 'PEN' },
    });
    // Las cuotas son las de la junta ofrecida, no las del monto pedido.
    expect(response.body.data.slots).toHaveLength(12);
  });

  it('con una junta exacta disponible la prefiere y no marca nada', async () => {
    // La cercana se siembra primero: por antigüedad ganaría ella.
    await seedCircle(10_200_000, '2042-02-01');
    const exacta = await seedCircle(PEDIDO, '2042-03-01');

    const response = await get(PEDIDO).expect(200);

    expect(response.body.data).toMatchObject({
      circleId: exacta,
      match: 'exact',
      requestedPayout: null,
      payout: { amount: PEDIDO, currency: 'PEN' },
    });
  });

  it('fuera del margen abre una junta nueva, que se declara como tal', async () => {
    // 11.700.000 está a 1.200.000, más que los 1.050.000 de la franja.
    await seedCircle(11_700_000, '2043-02-01');

    const response = await get(PEDIDO).expect(200);

    expect(response.body.data).toMatchObject({
      circleId: null,
      match: 'new',
      requestedPayout: null,
    });
  });
});
