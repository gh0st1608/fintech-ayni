import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { createTestApp } from '@test/support/create-test-app';
import { seededPrice } from '@test/support/seed-membership-price';
import { insertTestUser } from '@test/support/test-database';

/**
 * Bandas propias: ninguna otra prueba usa estos pozos. El emparejamiento exige el pozo exacto,
 * así que reservarlas es lo que hace deterministas estas comprobaciones aunque el resto de la
 * suite esté creando juntas en paralelo.
 */
const PRIVATE_PAYOUT = 11_850_000;
const PUBLIC_PAYOUT = 11_550_000;
const TURNS = 6;
const TERMS_VERSION = '2026-11';
/*
 * Con 6 turnos y las proporciones de prueba (25 % y 25 %) el turno 1 es Fastest Payout y el 6 es
 * Highest Return. La diferencia importa aquí porque `test/setup-env.ts` deja el perfil **público**
 * en el estricto —una junta terminada para cobrar primero y comprobante de ingresos para los
 * intermedios— y el **privado** en el que decidió COPAYNI-168. Así, una cuenta recién creada puede
 * abrir una junta privada en el turno 1, pero en una pública solo le queda el último.
 */
const FASTEST_POSITION = 1;
const LAST_POSITION = TURNS;

/**
 * Crear una junta privada e invitar (COPAYNI-161), de punta a punta.
 *
 * Dos cosas que solo se pueden comprobar aquí: que la API **deja pedir** una junta privada —el
 * dominio ya sabía, pero ningún DTO lo exponía— y que los tres endpoints de invitaciones son
 * solo de quien la abrió, con los dos errores distintos que eso exige.
 */
describe('Juntas privadas por invitación (COPAYNI-161, COPAYNI-162)', () => {
  let app: NestExpressApplication;
  let database: DataSource;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
    database = app.get(DataSource);
  });

  afterAll(() => app.close());

  async function signIn(): Promise<string> {
    const started = await http()
      .post('/v1/auth/start')
      .send({ identifier: `${randomUUID()}@mail.com`, type: 'email' })
      .expect(200);
    const verified = await http()
      .post('/v1/auth/verify')
      .send({ challengeId: started.body.data.challengeId, code: '1234' })
      .expect(200);
    const token: string = verified.body.data.accessToken;
    await http()
      .put('/v1/me/payout-method')
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'bank_account' })
      .expect(200);
    return token;
  }

  /** Abre una junta por el camino real de la app y devuelve su identificador. */
  async function originate(
    token: string,
    body: { payoutAmount: number; visibility?: 'public' | 'private'; position?: number },
  ): Promise<string> {
    const response = await http()
      .post('/v1/circles/join')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        circleId: null,
        intent: 'originate',
        months: TURNS,
        position: FASTEST_POSITION,
        termsVersion: TERMS_VERSION,
        ...body,
      });
    if (response.status !== 201) {
      throw new Error(`originate ${response.status}: ${JSON.stringify(response.body)}`);
    }
    return response.body.data.circleId as string;
  }

  const invite = (token: string, circleId: string, label: string) =>
    http()
      .post(`/v1/circles/${circleId}/invitations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ label });

  const listInvitations = (token: string, circleId: string) =>
    http().get(`/v1/circles/${circleId}/invitations`).set('Authorization', `Bearer ${token}`);

  const revoke = (token: string, circleId: string, invitationId: string) =>
    http()
      .delete(`/v1/circles/${circleId}/invitations/${invitationId}`)
      .set('Authorization', `Bearer ${token}`);

  it('la API deja pedir una junta privada, y se guarda privada', async () => {
    const token = await signIn();

    const circleId = await originate(token, {
      payoutAmount: PRIVATE_PAYOUT,
      visibility: 'private',
    });

    const [row] = await database.query<{ visibility: string; originated_by: string }[]>(
      'SELECT visibility, originated_by FROM circles WHERE id = $1',
      [circleId],
    );
    expect(row!.visibility).toBe('private');
    expect(row!.originated_by).not.toBeNull();
  });

  it('quien la abrió invita y recibe un enlace que puede compartir', async () => {
    const token = await signIn();
    const circleId = await originate(token, {
      payoutAmount: PRIVATE_PAYOUT,
      visibility: 'private',
    });

    const response = await invite(token, circleId, 'Hermano').expect(201);

    const { code, link, status, label, expiresOn, freeTurns, pending } = response.body.data;
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    expect(link).toBe(`ayni://junta?code=${code}`);
    expect(status).toBe('pending');
    expect(label).toBe('Hermano');
    expect(expiresOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Cinco libres: el sexto lo tomó quien abrió la junta.
    expect(freeTurns).toBe(5);
    expect(pending).toBe(1);
  });

  it('ve quién fue invitado, y anular deja la invitación sin servir', async () => {
    const token = await signIn();
    const circleId = await originate(token, {
      payoutAmount: PRIVATE_PAYOUT,
      visibility: 'private',
    });
    const mamá = await invite(token, circleId, 'Mamá').expect(201);
    await invite(token, circleId, 'Tía Rosa').expect(201);

    const before = await listInvitations(token, circleId).expect(200);
    expect(before.body.data.invitations).toHaveLength(2);
    expect(before.body.data.pending).toBe(2);

    await revoke(token, circleId, mamá.body.data.id).expect(204);

    const after = await listInvitations(token, circleId).expect(200);
    const revoked = (after.body.data.invitations as { id: string; status: string }[]).find(
      (one) => one.id === mamá.body.data.id,
    );
    expect(revoked!.status).toBe('revoked');
    expect(after.body.data.pending).toBe(1);
  });

  it('anular dos veces no finge que la segunda llegó a tiempo', async () => {
    const token = await signIn();
    const circleId = await originate(token, {
      payoutAmount: PRIVATE_PAYOUT,
      visibility: 'private',
    });
    const invitation = await invite(token, circleId, 'Hermano').expect(201);
    await revoke(token, circleId, invitation.body.data.id).expect(204);

    const second = await revoke(token, circleId, invitation.body.data.id).expect(409);

    expect(second.body.error.code).toBe('INVITATION_NOT_USABLE');
    expect(second.body.error.details.reason).toBe('revoked');
  });

  it('no se invita a una junta pública: ahí entra cualquiera sin invitación', async () => {
    const token = await signIn();
    const circleId = await originate(token, {
      payoutAmount: PUBLIC_PAYOUT,
      position: LAST_POSITION,
    });

    const response = await invite(token, circleId, 'Hermano').expect(403);

    expect(response.body.error.code).toBe('CIRCLE_NOT_PRIVATE');
  });

  it('a quien no es miembro no se le confirma siquiera que la junta existe', async () => {
    const dueño = await signIn();
    const extraña = await signIn();
    const circleId = await originate(dueño, {
      payoutAmount: PRIVATE_PAYOUT,
      visibility: 'private',
    });

    const response = await listInvitations(extraña, circleId).expect(404);

    expect(response.body.error.code).toBe('CIRCLE_NOT_FOUND');
  });

  it('un miembro que no la abrió no invita, y a él sí se le dice por qué', async () => {
    const dueño = await signIn();
    const circleId = await originate(dueño, {
      payoutAmount: PRIVATE_PAYOUT,
      visibility: 'private',
    });
    /*
     * Se inserta la membresía en lugar de unirse por la API porque todavía no existe el camino
     * de entrada a una junta privada: COPAYNI-164 la hace inalcanzable por su identificador para
     * quien no es miembro, y abrirlo para el invitado es COPAYNI-162.
     */
    const miembro = await insertTestUser(database);
    await database.query(
      `INSERT INTO circle_memberships (id, circle_id, user_id, position, idempotency_key, price)
       VALUES ($1, $2, $3, 2, $4, $5)`,
      [
        randomUUID(),
        circleId,
        miembro,
        randomUUID(),
        await seededPrice(app, { payout: PRIVATE_PAYOUT, turns: TURNS, position: 2 }),
      ],
    );
    const suToken = await tokenOf(miembro);

    const response = await invite(suToken, circleId, 'Tía Rosa').expect(403);

    expect(response.body.error.code).toBe('NOT_CIRCLE_ORIGINATOR');
  });

  /**
   * Entrar con la invitación (COPAYNI-162), de punta a punta.
   *
   * Lo que solo se puede comprobar aquí es la frontera: que la **misma** junta que no existe para
   * quien tiene su identificador sí se deja ver y entrar a quien tiene el código, y que la unión
   * que ocurre es la de siempre, con su pagaré y su precio congelado.
   */
  describe('Entrar con la invitación (COPAYNI-162)', () => {
    const preview = (token: string, code: string) =>
      http().get(`/v1/invitations/${code}`).set('Authorization', `Bearer ${token}`);

    const acceptInvitation = (token: string, code: string, position: number) =>
      http()
        .post(`/v1/invitations/${code}/accept`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ position, termsVersion: TERMS_VERSION });

    const declineInvitation = (token: string, code: string) =>
      http().post(`/v1/invitations/${code}/decline`).set('Authorization', `Bearer ${token}`);

    /** Una junta privada recién abierta y una invitación viva para alguien. */
    async function invited(): Promise<{
      dueño: string;
      invitada: string;
      circleId: string;
      code: string;
      invitationId: string;
    }> {
      const dueño = await signIn();
      const invitada = await signIn();
      const circleId = await originate(dueño, {
        payoutAmount: PRIVATE_PAYOUT,
        visibility: 'private',
      });
      const invitation = await invite(dueño, circleId, 'Rosa').expect(201);
      return {
        dueño,
        invitada,
        circleId,
        code: invitation.body.data.code as string,
        invitationId: invitation.body.data.id as string,
      };
    }

    it('la junta que no existe para quien tiene su identificador se deja ver y entrar con el código', async () => {
      const { dueño, invitada, circleId, code } = await invited();

      /*
       * Antes de usar el código, la junta no existe para ella por ningún camino (COPAYNI-164).
       * Es la mitad que esta historia tenía que abrir, y comprobarla aquí es lo que demuestra que
       * lo que abre la puerta es la invitación y no el identificador.
       */
      await http()
        .get('/v1/circles/slots')
        .query({ payoutAmount: PRIVATE_PAYOUT, months: TURNS, circleId })
        .set('Authorization', `Bearer ${invitada}`)
        .expect(404);

      const shown = await preview(invitada, code).expect(200);
      expect(shown.body.data.state).toBe('open');
      const circle = shown.body.data.circle as {
        circleId: string;
        payout: { amount: number };
        turns: number;
        match: string;
        slots: { payoutOn: string; available: boolean }[];
      };
      expect(circle.circleId).toBe(circleId);
      expect(circle.payout.amount).toBe(PRIVATE_PAYOUT);
      expect(circle.turns).toBe(TURNS);
      expect(circle.match).toBe('exact');
      // Cada turno con su fecha de cobro, que es lo que cambia el valor de entrar (maqueta 4a).
      expect(circle.slots).toHaveLength(TURNS);
      expect(circle.slots[1]!.payoutOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // El primero lo tomó quien abrió la junta; los otros cinco están libres.
      expect(circle.slots.filter((slot) => slot.available)).toHaveLength(5);

      const entered = await acceptInvitation(invitada, code, 2).expect(201);
      expect(entered.body.data.circleId).toBe(circleId);
      expect(entered.body.data.position).toBe(2);
      // La unión de siempre: con su precio congelado en la membresía (COPAYNI-55).
      const [row] = await database.query<{ price: unknown; terms_version: string }[]>(
        'SELECT price, terms_version FROM circle_memberships WHERE circle_id = $1 AND position = 2',
        [circleId],
      );
      expect(row!.price).not.toBeNull();
      expect(row!.terms_version).toBe(TERMS_VERSION);

      // Y quien invitó ve que entró, con el nombre que él mismo escribió.
      const listed = await listInvitations(dueño, circleId).expect(200);
      expect(listed.body.data.invitations[0].status).toBe('accepted');
      expect(listed.body.data.invitations[0].label).toBe('Rosa');
      expect(listed.body.data.pending).toBe(0);
      expect(listed.body.data.freeTurns).toBe(4);

      // Volver a abrir el enlace que ya usó no le dice que otro la usó: le dice que está dentro.
      const again = await preview(invitada, code).expect(200);
      expect(again.body.data.state).toBe('already_member');
      expect(again.body.data.memberOfCircleId).toBe(circleId);
      expect(again.body.data.circle).toBeNull();
    });

    it('la segunda persona con el mismo código se queda fuera', async () => {
      const { invitada, code } = await invited();
      const reenviada = await signIn();
      await acceptInvitation(invitada, code, 2).expect(201);

      const second = await acceptInvitation(reenviada, code, 3).expect(409);

      expect(second.body.error.code).toBe('INVITATION_NOT_USABLE');
      expect(second.body.error.details.reason).toBe('already_used');
    });

    it('rechazarla la deja sin servir, quien invitó lo ve y no se guarda quién rechazó', async () => {
      const { dueño, invitada, circleId, code, invitationId } = await invited();

      await declineInvitation(invitada, code).expect(204);

      const listed = await listInvitations(dueño, circleId).expect(200);
      expect(listed.body.data.invitations[0].status).toBe('declined');
      expect(listed.body.data.pending).toBe(0);
      const [row] = await database.query<{ declined_at: Date; accepted_by: string | null }[]>(
        'SELECT declined_at, accepted_by FROM circle_invitations WHERE id = $1',
        [invitationId],
      );
      expect(row!.declined_at).not.toBeNull();
      // «No queda nada registrado contra mí»: la fecha es todo lo que se guarda.
      expect(row!.accepted_by).toBeNull();

      const after = await acceptInvitation(invitada, code, 2).expect(409);
      expect(after.body.error.details.reason).toBe('declined');
    });

    it('una invitación anulada no muestra las condiciones ni deja entrar', async () => {
      const { dueño, invitada, circleId, code, invitationId } = await invited();
      await revoke(dueño, circleId, invitationId).expect(204);

      const shown = await preview(invitada, code).expect(200);
      expect(shown.body.data.state).toBe('revoked');
      /*
       * Y sin condiciones: quien invitó anuló ese enlace para cerrarle la puerta a esa persona, y
       * enseñarle el pozo y la duración después de anularlo la dejaría entreabierta.
       */
      expect(shown.body.data.circle).toBeNull();

      const denied = await acceptInvitation(invitada, code, 2).expect(409);
      expect(denied.body.error.details.reason).toBe('revoked');
    });

    it('un código que no existe no revela nada, y uno mal formado se rechaza antes', async () => {
      const token = await signIn();

      const missing = await preview(token, 'R7KQ2MXH').expect(404);
      expect(missing.body.error.code).toBe('INVITATION_NOT_FOUND');

      const malformed = await preview(token, 'no-vale').expect(400);
      expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('sin sesión no se mira una invitación: entrar a una junta abre un pagaré', async () => {
      await http().get('/v1/invitations/R7KQ2MXH').expect(401);
    });
  });

  /** Un token para un usuario que ya existe en la base: se le pone un correo y se entra con él. */
  async function tokenOf(userId: string): Promise<string> {
    const email = `${randomUUID()}@mail.com`;
    await database.query('UPDATE users SET email = $1 WHERE id = $2', [email, userId]);
    const started = await http()
      .post('/v1/auth/start')
      .send({ identifier: email, type: 'email' })
      .expect(200);
    const verified = await http()
      .post('/v1/auth/verify')
      .send({ challengeId: started.body.data.challengeId, code: '1234' })
      .expect(200);
    return verified.body.data.accessToken as string;
  }
});
