import './support/dev-staff-auth';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { type StaffRole } from '@src/shared/application/ports/staff-authenticator.port';
import { createTestApp } from '@test/support/create-test-app';
import { seededPrice } from '@test/support/seed-membership-price';
import { insertTestUser } from '@test/support/test-database';

/**
 * Banda propia: ninguna otra prueba usa este pozo con esta duración.
 *
 * No es cosmético. El emparejamiento exige el pozo exacto —`CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS`
 * vale 0— así que reservar la banda es lo que hace **deterministas** las comprobaciones del
 * emparejamiento: lo único que hay en ella es lo que inserta este archivo, aunque el resto de la
 * suite esté llenando la tabla en paralelo.
 */
const PAYOUT = 11_650_000;
const TURNS = 10;
/** Lejos en el futuro: la junta no ha empezado, así que admite miembros por todos los caminos. */
const STARTS_ON = '2044-05-01';

/**
 * Una junta privada no se filtra por ningún camino (COPAYNI-164).
 *
 * Tiene archivo propio porque el riesgo cruza superficies que no comparten pruebas, y porque el
 * coste de olvidar una no es un defecto funcional sino una fuga de datos de personas: una junta
 * familiar expuesta dice con quién ahorra alguien y cuánto.
 *
 * **Qué se comprueba aquí y qué no.** Los caminos que nombran la junta por su identificador son
 * deterministas y se comprueban de punta a punta. Las recomendaciones leen la tabla entera en
 * orden de antigüedad con un tope, así que una junta recién insertada no entra en la ventana: su
 * control positivo —la pública aparece, la privada no— vive en la prueba del repositorio contra
 * PostgreSQL, que sí lo hace de forma determinista, y aquí solo se afirma la ausencia.
 */
describe('Una junta privada no se filtra por ningún camino (COPAYNI-164)', () => {
  let app: NestExpressApplication;
  let database: DataSource;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
    database = app.get(DataSource);
  });

  afterAll(() => app.close());

  /** Una cuenta real de la app, con su token y su id. */
  async function signIn(): Promise<{ token: string; userId: string }> {
    const email = `${randomUUID()}@mail.com`;
    const started = await http()
      .post('/v1/auth/start')
      .send({ identifier: email, type: 'email' })
      .expect(200);
    const verified = await http()
      .post('/v1/auth/verify')
      .send({ challengeId: started.body.data.challengeId, code: '1234' })
      .expect(200);
    const [user] = await database.query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [
      email,
    ]);
    return { token: verified.body.data.accessToken as string, userId: user!.id };
  }

  async function staffToken(roles: StaffRole[]): Promise<{ token: string; email: string }> {
    const email = `${randomUUID()}@ayni.local`;
    const response = await http().post('/admin/v1/dev/sessions').send({ email, roles }).expect(201);
    return { token: response.body.data.accessToken as string, email };
  }

  /** Una junta en la banda reservada, con los miembros que se le pasen. */
  async function circle(
    visibility: 'public' | 'private',
    members: readonly string[] = [],
  ): Promise<string> {
    const id = randomUUID();
    await database.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, visibility)
       VALUES ($1, $2, 'PEN', $3, $4, $5)`,
      [id, PAYOUT, TURNS, STARTS_ON, visibility],
    );
    for (const [index, userId] of members.entries()) {
      const position = index + 1;
      await database.query(
        `INSERT INTO circle_memberships (id, circle_id, user_id, position, idempotency_key, price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          id,
          userId,
          position,
          randomUUID(),
          await seededPrice(app, { payout: PAYOUT, turns: TURNS, position }),
        ],
      );
    }
    return id;
  }

  const slots = (token: string, query: Record<string, string | number>) =>
    http()
      .get('/v1/circles/slots')
      .query({ payoutAmount: PAYOUT, months: TURNS, ...query })
      .set('Authorization', `Bearer ${token}`);

  const get = (path: string, token: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`);

  // ───────────────────────── Camino 1: las recomendaciones ─────────────────────────

  it('no aparece en el carrusel de recomendados de quien no fue invitado', async () => {
    const { token } = await signIn();
    const ajena = await insertTestUser(database);
    const privada = await circle('private', [ajena]);

    const response = await get('/v1/circles/recommended', token).expect(200);
    const ids = (response.body.data.items as { circleId: string }[]).map(
      ({ circleId }) => circleId,
    );
    expect(ids).not.toContain(privada);
  });

  // ──────────────────────── Camino 2: el emparejamiento automático ────────────────────────

  it('el emparejamiento no la ofrece aunque sea la única con las condiciones exactas', async () => {
    // El camino más peligroso de la épica: empareja por condiciones **sin que nadie elija la
    // junta**, así que una privada emparejada aquí metería a un desconocido en una junta familiar
    // sin invitación y sin que ninguna pantalla lo mostrara.
    const { token } = await signIn();
    const ajena = await insertTestUser(database);
    await circle('private', [ajena]);

    // `circleId: null` es «no había ninguna, te abro una nueva»: la privada no se tocó.
    const sinPublica = await slots(token, {}).expect(200);
    expect(sinPublica.body.data.circleId).toBeNull();

    // Y con una pública en la misma banda, se empareja con esa. La comprobación en los dos
    // sentidos es lo que distingue «la excluye» de «no empareja nada en esta banda».
    const publica = await circle('public', [await insertTestUser(database)]);
    const conPublica = await slots(token, {}).expect(200);
    expect(conPublica.body.data.circleId).toBe(publica);
  });

  // ─────────────────── Camino 3: nombrarla por su identificador ───────────────────

  it('cotizar sus puestos con su id responde lo mismo que un id inexistente', async () => {
    // Sin esta puerta, quien tuviera el identificador recibía la confirmación de que la junta
    // existe, sus condiciones exactas, qué turnos quedan libres y a qué precio.
    const { token } = await signIn();
    const ajena = await insertTestUser(database);
    const privada = await circle('private', [ajena]);

    const negada = await slots(token, { circleId: privada }).expect(404);
    const inexistente = await slots(token, { circleId: randomUUID() }).expect(404);

    expect(negada.body.error.code).toBe('CIRCLE_NOT_FOUND');
    // Idéntica, no solo del mismo código: responder «no es tuya» ya confirmaría que existe.
    expect(negada.body.error).toEqual(inexistente.body.error);
  });

  it('unirse con su id responde lo mismo que un id inexistente', async () => {
    // El fallo más grave de la épica: el filtro de las consultas no interviene cuando el cliente
    // nombra la junta, así que por aquí se entraba a una junta privada teniendo solo su id.
    const { token } = await signIn();
    const ajena = await insertTestUser(database);
    const privada = await circle('private', [ajena]);

    const join = (circleId: string) =>
      http()
        .post('/v1/circles/join')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          circleId,
          payoutAmount: PAYOUT,
          months: TURNS,
          position: 4,
          termsVersion: '2026-11',
        });

    const negada = await join(privada).expect(404);
    const inexistente = await join(randomUUID()).expect(404);

    expect(negada.body.error.code).toBe('CIRCLE_NOT_FOUND');
    expect(negada.body.error).toEqual(inexistente.body.error);

    // Y no entró: la junta sigue con su único miembro.
    const [miembros] = await database.query<{ count: string }[]>(
      'SELECT COUNT(*) AS count FROM circle_memberships WHERE circle_id = $1',
      [privada],
    );
    expect(miembros?.count).toBe('1');
  });

  it('pedir su detalle con su id responde lo mismo que un id inexistente', async () => {
    const { token } = await signIn();
    const ajena = await insertTestUser(database);
    const privada = await circle('private', [ajena]);

    const negada = await get(`/v1/me/circles/${privada}`, token).expect(404);
    const inexistente = await get(`/v1/me/circles/${randomUUID()}`, token).expect(404);

    expect(negada.body.error).toEqual(inexistente.body.error);
  });

  it('la puerta discrimina por visibilidad, no niega a todo el mundo', async () => {
    // El control que impide que estas pruebas pasen por una razón equivocada: con **la misma
    // petición**, cambiando solo la visibilidad de la junta, la pública sí se cotiza.
    const { token } = await signIn();
    const publica = await circle('public', [await insertTestUser(database)]);

    const response = await slots(token, { circleId: publica }).expect(200);
    expect(response.body.data).toMatchObject({ circleId: publica, months: TURNS });
    expect(response.body.data.slots).toHaveLength(TURNS);
  });

  it('su propio miembro sí la alcanza y ve que es privada', async () => {
    // La otra mitad del control: si la puerta negara también al miembro, quien está dentro no
    // podría ver su junta. `visibility` viaja en el detalle porque solo lo ve un miembro vigente.
    const { token, userId } = await signIn();
    const privada = await circle('private', [userId]);

    const response = await get(`/v1/me/circles/${privada}`, token).expect(200);
    expect(response.body.data).toMatchObject({ circleId: privada, visibility: 'private' });
  });

  // ─────────────────── Camino 6: listados y conteos públicos ───────────────────

  it('no aparece en las juntas de quien no es miembro', async () => {
    const { token } = await signIn();
    const ajena = await insertTestUser(database);
    const privada = await circle('private', [ajena]);

    const response = await get('/v1/me/circles?status=active', token).expect(200);
    const ids = (response.body.data.items as { circleId: string }[]).map(
      ({ circleId }) => circleId,
    );
    expect(ids).not.toContain(privada);
  });

  // ─────────────────── Camino 4: el back-office la ve, y queda registrado ───────────────────

  it('el personal la ve, y la consulta queda en staff_audit_log', async () => {
    // Que el personal la vea es **correcto**: operar una junta familiar exige verla. Lo que el
    // ticket exige es que esa lectura quede registrada, porque es el único camino legítimo a una
    // junta privada ajena. Mismo criterio que `user.view` con los datos de una persona.
    const { token } = await staffToken(['support']);
    const ajena = await insertTestUser(database);
    const privada = await circle('private', [ajena]);

    const response = await get(`/admin/v1/circles/${privada}`, token).expect(200);
    expect(response.body.data.circleId).toBe(privada);

    const [registro] = await database.query<{ outcome: string }[]>(
      `SELECT outcome FROM staff_audit_log WHERE action = 'circle.view' AND entity_id = $1`,
      [privada],
    );
    expect(registro?.outcome).toBe('succeeded');
  });

  it('listar juntas también queda registrado, con el actor', async () => {
    const { token, email } = await staffToken(['operations']);
    await get('/admin/v1/circles', token).expect(200);

    const filas = await database.query<{ outcome: string }[]>(
      `SELECT outcome FROM staff_audit_log WHERE action = 'circle.search' AND actor_email = $1`,
      [email],
    );
    expect(filas).toHaveLength(1);
    expect(filas[0]?.outcome).toBe('succeeded');
  });
});
