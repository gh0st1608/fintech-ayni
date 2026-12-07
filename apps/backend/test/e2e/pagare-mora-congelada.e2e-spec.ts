import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { Period } from '@src/shared/domain/value-objects/period';
import { createTestApp } from '@test/support/create-test-app';
import { seededPrice } from '@test/support/seed-membership-price';
import { insertTestUser } from '@test/support/test-database';

/**
 * Lo que el pagaré dice sobre la mora cuando la junta ya congeló la suya (COPAYNI-165).
 *
 * Lo que aquí se comprueba y no se puede comprobar más abajo es el documento **escrito**: el texto
 * que la persona firma, tal como queda en `membership_agreements.note_text`. Es el artefacto del
 * que habla el defecto —una incoherencia entre lo firmado y lo ejecutado— y el que vuelve real
 * cualquier publicación de `DELINQUENCY_GRACE_DAYS` o `LATE_FEE_BPS`.
 *
 * La junta es propia de este archivo —un pozo que nadie más usa— porque las e2e corren en paralelo
 * contra la misma base.
 */
describe('El pagaré de una vacante declara la mora congelada (COPAYNI-165)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
  });

  afterAll(() => app.close());

  async function signIn(): Promise<{ token: string; userId: string }> {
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
    const me = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return { token, userId: me.body.data.id as string };
  }

  const PAYOUT = 1_050_000;
  const TURNS = 10;
  /** Turno 8: está en la segunda mitad, así que no pide confianza (COPAYNI-60). */
  const VACANTE = 8;
  /** La que la junta congeló: no se parece a la vigente de las pruebas (3 días, 300 bps). */
  const CONGELADA = { graceDays: 11, lateFeeBps: 4_200 };

  /**
   * Una junta en curso con el turno 8 vacante y su mora ya fijada.
   *
   * Las columnas `delinquency_*` se escriben aquí a mano porque en producción las fija la primera
   * corrida del motor con `COALESCE` (COPAYNI-130), y el motor no tiene por qué correr para que
   * este documento esté bien.
   */
  async function juntaEnCursoConVacante(): Promise<string> {
    const dataSource = app.get(DataSource);
    const circleId = randomUUID();
    const current = Period.fromDate(new Date(), 'America/Lima');
    const startsOn = current.addMonths(-2);
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state,
                            current_period, delinquency_grace_days, delinquency_late_fee_bps,
                            delinquency_refund_penalty_bps)
       VALUES ($1, $2, 'PEN', $3, $4, 'contributing', $5, $6, $7, 1000)`,
      [
        circleId,
        PAYOUT,
        TURNS,
        `${startsOn.toString()}-01`,
        `${current.toString()}-01`,
        CONGELADA.graceDays,
        CONGELADA.lateFeeBps,
      ],
    );
    const expelled = await insertTestUser(dataSource);
    await dataSource.query(
      `INSERT INTO circle_memberships
         (id, circle_id, user_id, position, idempotency_key, expelled_at, price)
       VALUES ($1, $2, $3, $4, $5, now(), $6)`,
      [
        randomUUID(),
        circleId,
        expelled,
        VACANTE,
        randomUUID(),
        await seededPrice(app, { payout: PAYOUT, turns: TURNS, position: VACANTE }),
      ],
    );
    await dataSource.query(
      `INSERT INTO circle_expulsions
         (circle_id, user_id, position, period, expelled_on, overdue_amount, late_fee_amount,
          paid_amount, refund_amount, currency)
       VALUES ($1, $2, $3, $4, $5, 105000, 3150, 0, 0, 'PEN')`,
      [circleId, expelled, VACANTE, `${startsOn.toString()}-01`, `${startsOn.toString()}-20`],
    );
    return circleId;
  }

  /**
   * Los dos textos que la persona firma. El contrato lleva la gracia y el cargo; el pagaré, el
   * cargo, que es el que hace exigible la deuda. Los dos salen del mismo `AgreementTerms`.
   */
  const documentsOf = async (
    circleId: string,
    userId: string,
  ): Promise<{ contract: string; note: string }> => {
    const [row] = await app.get(DataSource).query<{ contract_text: string; note_text: string }[]>(
      `SELECT contract_text, note_text FROM membership_agreements
           WHERE circle_id = $1 AND user_id = $2`,
      [circleId, userId],
    );
    return { contract: row!.contract_text, note: row!.note_text };
  };

  it('el texto firmado lleva la gracia y la mora de la junta, no las de hoy', async () => {
    const circleId = await juntaEnCursoConVacante();
    const { token, userId } = await signIn();
    const key = randomUUID();

    await request(app.getHttpServer())
      .post('/v1/circles/join')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({
        circleId,
        payoutAmount: PAYOUT,
        months: TURNS,
        position: VACANTE,
        termsVersion: '2026-11',
      })
      .expect(201);

    const firmado = await documentsOf(circleId, userId);
    expect(firmado.contract).toContain('Días de gracia desde el vencimiento: 11.');
    expect(firmado.contract).toContain('Cargo por mora sobre la cuota vencida: 42.00 %.');
    expect(firmado.note).toContain('cargo por mora de 42.00 % sobre cada cuota vencida');
    // Y no las vigentes, que son las que declaraba antes del arreglo.
    expect(firmado.contract).not.toContain('Días de gracia desde el vencimiento: 3.');
    expect(firmado.contract).not.toContain('Cargo por mora sobre la cuota vencida: 3.00 %.');
    expect(firmado.note).not.toContain('3.00 %');

    // El reintento con la misma clave reabre el pagaré: tiene que decir exactamente lo mismo.
    await request(app.getHttpServer())
      .post('/v1/circles/join')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({
        circleId,
        payoutAmount: PAYOUT,
        months: TURNS,
        position: VACANTE,
        termsVersion: '2026-11',
      })
      .expect(200);

    expect(await documentsOf(circleId, userId)).toEqual(firmado);
  });
});
