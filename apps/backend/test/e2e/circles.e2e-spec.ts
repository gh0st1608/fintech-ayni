import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

import { createTestApp, VALID_TOKEN } from '@test/support/create-test-app';

describe('GET /v1/circles/join-config', () => {
  let app: NestExpressApplication;

  afterEach(async () => {
    await app.close();
  });

  it('devuelve los montos de unión según docs/api/circles.md', async () => {
    app = await createTestApp();

    const response = await request(app.getHttpServer())
      .get('/v1/circles/join-config')
      .set('Authorization', `Bearer ${VALID_TOKEN}`)
      .expect(200);

    expect(response.body).toEqual({
      success: true,
      data: {
        payout: {
          min: { amount: 300000, currency: 'PEN' },
          max: { amount: 12000000, currency: 'PEN' },
          step: { amount: 50000, currency: 'PEN' },
        },
        userPayoutLimit: null,
        savingProgramMax: { amount: 100000000, currency: 'PEN' },
        currencies: [
          { code: 'PEN', official: true, rateToOfficial: '1' },
          { code: 'USD', official: false, rateToOfficial: '3.75' },
        ],
        // Sin la cabecera `x-ayni-cadences` solo va la mensual, que es lo que recibe la app
        // publicada: con una sola cadencia no muestra el paso de frecuencia (COPAYNI-115, 116).
        cadences: [{ id: 'monthly', unit: 'Mes', turnDays: 30, default: true }],
        termsVersion: '2026-11',
        // Cómo nace una junta (COPAYNI-157): `immediate` es el valor de producción y el que
        // recibe la app publicada, que no sabe esperar en una cola.
        originationMode: 'immediate',
      },
      traceId: response.headers['x-trace-id'],
    });
  });

  it('en USD devuelve los montos equivalentes (pending-scope M6)', async () => {
    app = await createTestApp();

    const response = await request(app.getHttpServer())
      .get('/v1/circles/join-config?currency=USD')
      .set('Authorization', `Bearer ${VALID_TOKEN}`)
      .expect(200);

    expect(response.body.data).toMatchObject({
      payout: {
        min: { amount: 80000, currency: 'USD' },
        max: { amount: 3200000, currency: 'USD' },
        step: { amount: 10000, currency: 'USD' },
      },
      savingProgramMax: { amount: 26666600, currency: 'USD' },
    });
  });

  it.each([
    ['no habilitada', 'EUR', 'not_supported'],
    ['mal escrita', 'usd', undefined],
  ])('rechaza una moneda %s con 400', async (_case, currency, reason) => {
    app = await createTestApp();

    const response = await request(app.getHttpServer())
      .get(`/v1/circles/join-config?currency=${currency}`)
      .set('Authorization', `Bearer ${VALID_TOKEN}`)
      .expect(400);
    expect(response.body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    if (reason) expect(response.body.error.details).toEqual({ currency: reason });
  });

  it.each([
    ['sin cabecera', undefined],
    ['con un token inválido', 'Bearer otro-token'],
  ])('responde 401 %s', async (_case, authorization) => {
    app = await createTestApp();
    const call = request(app.getHttpServer()).get('/v1/circles/join-config');
    if (authorization) void call.set('Authorization', authorization);

    const response = await call.expect(401);
    expect(response.body).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' } });
  });

  it('con el verificador de producción, ningún token es válido hasta que exista auth', async () => {
    app = await createTestApp({ verifier: null });

    await request(app.getHttpServer())
      .get('/v1/circles/join-config')
      .set('Authorization', `Bearer ${VALID_TOKEN}`)
      .expect(401);
  });
});

describe('GET /v1/circles/installment-options', () => {
  let app: NestExpressApplication;

  // Una app por prueba: el rate limit de las pruebas es de 5 peticiones.
  beforeEach(async () => {
    app = await createTestApp();
  });

  afterEach(() => app.close());

  const get = (query: string) =>
    request(app.getHttpServer())
      .get(`/v1/circles/installment-options${query}`)
      .set('Authorization', `Bearer ${VALID_TOKEN}`);

  it('devuelve las cuotas por duración para el payout elegido', async () => {
    const response = await get('?payoutAmount=3000000').expect(200);

    // El contrato completo, con la duración derivada de la cadencia y el alias `months` que
    // sigue leyendo la app publicada (COPAYNI-125).
    const option = (turns: number, installment: number) => ({
      turns,
      months: turns,
      installment: { amount: installment, currency: 'PEN' },
      cadence: 'monthly',
      unit: 'Mes',
      approximateDays: turns * 30,
    });
    expect(response.body.data).toEqual({
      payout: { amount: 3000000, currency: 'PEN' },
      cadence: 'monthly',
      options: [option(6, 500000), option(10, 300000), option(12, 250000)],
      alternatives: [],
    });
  });

  it('en USD usa el rango en USD: el máximo de PEN (120.000) lo supera', async () => {
    const response = await get('?payoutAmount=840000&currency=USD').expect(200);
    expect(response.body.data.payout).toEqual({ amount: 840000, currency: 'USD' });
    expect(response.body.data.options).toContainEqual({
      turns: 6,
      months: 6,
      installment: { amount: 140000, currency: 'USD' },
      cadence: 'monthly',
      unit: 'Mes',
      approximateDays: 180,
    });

    await get('?payoutAmount=12000000&currency=USD').expect(422);
  });

  it('omite las duraciones que no dan cuotas exactas', async () => {
    // 3.500,00 entre 6 o 12 no da céntimos exactos; entre 10 sí.
    const response = await get('?payoutAmount=350000').expect(200);
    const { options } = response.body.data as { options: { months: number }[] };
    expect(options.map(({ months }) => months)).toEqual([10]);
  });

  it.each([
    ['bajo el mínimo', '250000'],
    ['sobre el máximo', '12050000'],
    ['fuera del salto del slider', '310000'],
  ])('responde 422 PAYOUT_NOT_ALLOWED con un payout %s', async (_case, amount) => {
    const response = await get(`?payoutAmount=${amount}`).expect(422);
    expect(response.body.error.code).toBe('PAYOUT_NOT_ALLOWED');
  });

  it.each([
    ['sin payoutAmount', ''],
    ['con un payoutAmount no entero', '?payoutAmount=3000000.5'],
    ['con texto', '?payoutAmount=mucho'],
    ['con parámetros no declarados', '?payoutAmount=3000000&extra=1'],
  ])('responde 400 VALIDATION_ERROR %s', async (_case, query) => {
    const response = await get(query).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('exige autenticación', async () => {
    await request(app.getHttpServer())
      .get('/v1/circles/installment-options?payoutAmount=3000000')
      .expect(401);
  });
});
