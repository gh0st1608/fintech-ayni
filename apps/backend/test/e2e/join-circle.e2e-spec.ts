import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { SettleMemberDebtUseCase } from '@src/modules/circles/application/use-cases/settle-member-debt.use-case';
import { Period } from '@src/shared/domain/value-objects/period';
import { createTestApp } from '@test/support/create-test-app';

/**
 * `POST /v1/circles/join` (COPAYNI-31) con usuarios reales y las reglas provisionales por
 * defecto: National ID asumido y sin límite mensual. Usa payouts propios para no cruzarse con
 * los círculos de las demás pruebas.
 */
describe('POST /v1/circles/join', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
  });

  afterAll(() => app.close());

  async function signIn(method: string | null = 'bank_account'): Promise<string> {
    const started = await request(app.getHttpServer())
      .post('/v1/auth/start')
      .send({ identifier: `${randomUUID()}@mail.com`, type: 'email' })
      .expect(200);
    const verified = await request(app.getHttpServer())
      .post('/v1/auth/verify')
      .send({ challengeId: started.body.data.challengeId, code: '1234' })
      .expect(200);
    const token: string = verified.body.data.accessToken;
    if (method) {
      await request(app.getHttpServer())
        .put('/v1/me/payout-method')
        .set('Authorization', `Bearer ${token}`)
        .send({ method })
        .expect(200);
    }
    return token;
  }

  const join = (
    token: string,
    body: Record<string, unknown>,
    key: string | null = randomUUID(),
  ) => {
    const call = request(app.getHttpServer())
      .post('/v1/circles/join')
      .set('Authorization', `Bearer ${token}`);
    // Acepta los términos vigentes salvo que la prueba diga otra cosa (COPAYNI-86).
    return (key === null ? call : call.set('Idempotency-Key', key)).send({
      termsVersion: TERMS_VERSION,
      ...body,
    });
  };

  /** Versión por defecto de CIRCLE_TERMS_VERSION. */
  const TERMS_VERSION = '2026-11';

  // 87.500 en 10 meses: cuotas exactas y en un salto del slider.
  const NEW_CIRCLE = { circleId: null, payoutAmount: 8_750_000, months: 10, position: 3 };

  it("abre un Game'ya en USD y lo ofrece solo a quien elige USD (pending-scope M2)", async () => {
    // USD 23.500 en 10 meses: un payout propio, que también es un salto válido en PEN.
    const usdCircle = { ...NEW_CIRCLE, payoutAmount: 2_350_000, currency: 'USD' };
    const ana = await signIn();
    const created = await join(ana, usdCircle).expect(201);
    expect(created.body.data).toMatchObject({
      payout: { amount: 2_350_000, currency: 'USD' },
      created: true,
    });
    expect(created.body.data.installments[0].currency).toBe('USD');
    const { circleId } = created.body.data as { circleId: string };

    const beto = await signIn();
    const slots = (currency?: string) =>
      request(app.getHttpServer())
        .get('/v1/circles/slots')
        .query({ payoutAmount: 2_350_000, months: 10, ...(currency ? { currency } : {}) })
        .set('Authorization', `Bearer ${beto}`);
    const inUsd = await slots('USD').expect(200);
    expect(inUsd.body.data.circleId).toBe(circleId);
    // El mismo monto en PEN es otro Game'ya: no se mezclan monedas.
    const inPen = await slots().expect(200);
    expect(inPen.body.data.circleId).not.toBe(circleId);
  });

  it('abre el círculo nuevo, responde lo mismo al reintentar y lo ofrece a los demás', async () => {
    const ana = await signIn();
    const key = randomUUID();
    const created = await join(ana, NEW_CIRCLE, key).expect(201);
    const startsOn = Period.fromDate(new Date(), 'America/Lima').addMonths(1);

    expect(created.body.data).toMatchObject({
      startsOn: startsOn.toString(),
      payout: { amount: 8_750_000, currency: 'PEN' },
      months: 10,
      position: 3,
      payoutPeriod: startsOn.addMonths(2).toString(),
      type: 'lowest_fees',
      created: true,
    });
    expect(created.body.data.installments).toHaveLength(10);
    const { circleId } = created.body.data as { circleId: string };

    const retry = await join(ana, NEW_CIRCLE, key).expect(200);
    expect(retry.body.data).toEqual({ ...created.body.data, created: false });
    await join(ana, { ...NEW_CIRCLE, position: 4 }, key)
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('IDEMPOTENCY_KEY_REUSED'));

    // fill_oldest (R2): el siguiente usuario recibe ese círculo con el slot 3 ocupado.
    const beto = await signIn();
    const slots = await request(app.getHttpServer())
      .get('/v1/circles/slots')
      .query({ payoutAmount: 8_750_000, months: 10 })
      .set('Authorization', `Bearer ${beto}`)
      .expect(200);
    expect(slots.body.data.circleId).toBe(circleId);
    expect(slots.body.data.slots[2].available).toBe(false);

    await join(beto, { ...NEW_CIRCLE, circleId })
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('SLOT_TAKEN'));
    await join(beto, { ...NEW_CIRCLE, circleId, position: 4 })
      .expect(201)
      .expect(({ body }) => expect(body.data).toMatchObject({ circleId, position: 4 }));
  });

  it('el expulsado por impago responde MEMBER_BLOCKED hasta saldar su deuda (COPAYNI-57)', async () => {
    const ana = await signIn();
    // 88.000 en 10 meses: un círculo propio de esta prueba.
    const first = await join(ana, { ...NEW_CIRCLE, payoutAmount: 8_800_000 }).expect(201);
    const { circleId } = first.body.data as { circleId: string };
    // La expulsión la registra la tarea diaria; aquí se simula con la misma fila que guarda.
    const dataSource = app.get(DataSource);
    const [member] = await dataSource.query<{ user_id: string }[]>(
      'SELECT user_id FROM circle_memberships WHERE circle_id = $1',
      [circleId],
    );
    const userId = member!.user_id;
    await dataSource.query(
      `INSERT INTO circle_expulsions (circle_id, user_id, position, period, expelled_on,
                                      overdue_amount, late_fee_amount, refund_amount, currency)
       VALUES ($1, $2, 3, date_trunc('month', now())::date, now()::date, 880000, 26400, 0, 'PEN')`,
      [circleId, userId],
    );

    const other = { ...NEW_CIRCLE, payoutAmount: 8_850_000 };
    await join(ana, other)
      .expect(409)
      .expect(({ body }) =>
        expect(body.error).toMatchObject({
          code: 'MEMBER_BLOCKED',
          details: { amountDue: '906400', currency: 'PEN' },
        }),
      );

    await expect(app.get(SettleMemberDebtUseCase).execute({ userId, circleId })).resolves.toBe(
      true,
    );
    await join(ana, other).expect(201);
  });

  it('sin método de cobro responde PAYOUT_METHOD_REQUIRED y no reserva nada', async () => {
    const token = await signIn(null);
    const key = randomUUID();
    await join(token, { ...NEW_CIRCLE, payoutAmount: 9_000_000 }, key)
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('PAYOUT_METHOD_REQUIRED'));

    await request(app.getHttpServer())
      .put('/v1/me/payout-method')
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'wallet' })
      .expect(200);
    // La misma clave sirve después de elegir el método: el intento anterior no guardó nada.
    await join(token, { ...NEW_CIRCLE, payoutAmount: 9_000_000 }, key).expect(201);
  });

  it('un usuario nuevo no puede tomar Fastest Payout: SLOT_NOT_ALLOWED (COPAYNI-60)', async () => {
    const token = await signIn();
    await join(token, { ...NEW_CIRCLE, payoutAmount: 9_500_000, position: 1 })
      .expect(422)
      .expect(({ body }) => {
        expect(body.error.code).toBe('SLOT_NOT_ALLOWED');
        expect(body.error.details).toEqual(expect.objectContaining({ reason: 'trust_required' }));
      });
    // El turno 3 está en la primera mitad: el payout neto ya descuenta la retención.
    const joined = await join(token, { ...NEW_CIRCLE, payoutAmount: 9_500_000 }).expect(201);
    expect(joined.body.data).toMatchObject({
      netPayout: { amount: 9_500_000 - 2 * 950_000, currency: 'PEN' },
      retention: { amount: 2 * 950_000, currency: 'PEN' },
    });
  });

  it('valida la Idempotency-Key, el cuerpo y que el círculo exista', async () => {
    const token = await signIn();
    await join(token, NEW_CIRCLE, null)
      .expect(400)
      .expect(({ body }) =>
        expect(body.error).toMatchObject({
          code: 'VALIDATION_ERROR',
          details: { 'Idempotency-Key': 'invalid' },
        }),
      );
    await join(token, NEW_CIRCLE, 'corta').expect(400);
    await join(token, { ...NEW_CIRCLE, circleId: 'nope' }).expect(400);
    await join(token, { ...NEW_CIRCLE, circleId: undefined }).expect(400);
    await join(token, { ...NEW_CIRCLE, months: 7 })
      .expect(400)
      .expect(({ body }) => expect(body.error.details).toEqual({ months: 'not_offered' }));
    await join(token, { ...NEW_CIRCLE, circleId: randomUUID() })
      .expect(404)
      .expect(({ body }) => expect(body.error.code).toBe('CIRCLE_NOT_FOUND'));
  });

  it('exige aceptar los términos vigentes y guarda la versión aceptada (COPAYNI-86)', async () => {
    const ana = await signIn();
    const body = { ...NEW_CIRCLE, payoutAmount: 8_650_000 };
    const missing = await join(ana, { ...body, termsVersion: undefined }).expect(400);
    expect(missing.body.error).toMatchObject({ code: 'VALIDATION_ERROR' });
    const outdated = await join(ana, { ...body, termsVersion: '2025-01' }).expect(400);
    expect(outdated.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { termsVersion: 'outdated' },
    });

    const joined = await join(ana, body).expect(201);
    const [row] = await app
      .get(DataSource)
      .query<{ terms_version: string; terms_accepted_at: Date }[]>(
        'SELECT terms_version, terms_accepted_at FROM circle_memberships WHERE circle_id = $1',
        [joined.body.data.circleId],
      );
    expect(row?.terms_version).toBe(TERMS_VERSION);
    expect(row?.terms_accepted_at).toBeInstanceOf(Date);
  });

  it('declara la intención de originar y la registra en la junta (COPAYNI-152)', async () => {
    const ana = await signIn();

    const originated = await join(ana, { ...NEW_CIRCLE, intent: 'originate' }).expect(201);

    const [row] = await app
      .get(DataSource)
      .query<{ originated_by: string | null }[]>(
        'SELECT originated_by FROM circles WHERE id = $1',
        [originated.body.data.circleId],
      );
    expect(row?.originated_by).toEqual(expect.stringMatching(/.+/));

    // Y el camino de compatibilidad sigue abriendo la junta, pero sin atribuirla: nadie declaró
    // que estuviera originando.
    const bea = await signIn();
    const implicit = await join(bea, { ...NEW_CIRCLE, payoutAmount: 9_150_000 }).expect(201);
    const [legacy] = await app
      .get(DataSource)
      .query<{ originated_by: string | null }[]>(
        'SELECT originated_by FROM circles WHERE id = $1',
        [implicit.body.data.circleId],
      );
    expect(legacy?.originated_by).toBeNull();
  });

  it('unirse no crea juntas: ni sin circleId ni declarando originar con uno (COPAYNI-152)', async () => {
    const token = await signIn();

    await join(token, { ...NEW_CIRCLE, intent: 'join' })
      .expect(400)
      .expect(({ body }) => expect(body.error.details).toEqual({ circleId: 'required_to_join' }));
    const existing = await join(token, { ...NEW_CIRCLE, intent: 'originate' }).expect(201);
    await join(token, {
      ...NEW_CIRCLE,
      circleId: existing.body.data.circleId,
      intent: 'originate',
      position: 4,
    })
      .expect(400)
      .expect(({ body }) =>
        expect(body.error.details).toEqual({ circleId: 'not_allowed_when_originating' }),
      );
    // Una intención que no existe no se interpreta: se rechaza.
    await join(token, { ...NEW_CIRCLE, intent: 'abrir' }).expect(400);
  });

  it('sin token responde 401', async () => {
    await request(app.getHttpServer()).post('/v1/circles/join').send(NEW_CIRCLE).expect(401);
  });
});
