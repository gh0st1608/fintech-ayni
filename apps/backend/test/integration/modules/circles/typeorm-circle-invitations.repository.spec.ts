import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { InvitationCodeTakenError } from '@src/modules/circles/application/ports/circle-invitations.port';
import { CircleInvitation } from '@src/modules/circles/domain/entities/circle-invitation';
import { InvitationCode } from '@src/modules/circles/domain/value-objects/invitation-code';
import { CircleInvitationEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-invitation.entity';
import { TypeOrmCircleInvitationsRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle-invitations.repository';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const STARTS_ON = '2027-03-01';

/**
 * El adaptador de invitaciones contra PostgreSQL real (COPAYNI-161).
 *
 * Tres cosas que el doble en memoria no puede demostrar:
 *
 * 1. Que la caducidad sale de `circles.starts_on` por el JOIN y no de una columna de la tabla.
 *    Si alguien «arreglara» la consulta quitando el JOIN, el doble seguiría verde y la API
 *    respondería invitaciones sin fecha de vencimiento.
 * 2. Que el código repetido lo rechaza el índice único de la base, que es el único sitio donde
 *    dos peticiones simultáneas se pueden cruzar de verdad.
 * 3. Que los tres desenlaces son **condicionales en la propia escritura**: una invitación ya
 *    aceptada no se anula, y dos personas con el mismo código no entran las dos. Lo decide el
 *    `WHERE` del UPDATE, no una lectura previa, porque es el único sitio donde dos peticiones
 *    simultáneas se cruzan de verdad.
 */
describe('TypeOrmCircleInvitationsRepository (COPAYNI-161, COPAYNI-162)', () => {
  let dataSource: DataSource;
  let repository: TypeOrmCircleInvitationsRepository;
  let circleId: string;
  let otherCircleId: string;
  let originator: string;

  beforeAll(async () => {
    dataSource = await openTestDatabase([CircleInvitationEntity]);
    repository = new TypeOrmCircleInvitationsRepository(
      dataSource.getRepository(CircleInvitationEntity),
    );
    originator = await insertTestUser(dataSource);
    circleId = await insertCircle();
    otherCircleId = await insertCircle();
  });

  afterAll(() => dataSource.destroy());

  /*
   * Juntas propias de este archivo, y se borran al final: la tabla tiene un índice único sobre el
   * código en **toda** la tabla, así que lo que se limpia por junta no basta para aislar nada.
   * Lo que aísla es que los códigos se generan al azar en un espacio de 8,5 × 10¹¹.
   */
  async function insertCircle(): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, starts_on, turns, visibility, originated_by)
       VALUES ($1, 6000000, 'PEN', $2, 6, 'private', $3)`,
      [id, STARTS_ON, originator],
    );
    return id;
  }

  const issue = async (
    label: string,
    overrides: { circleId?: string; createdAt?: Date } = {},
  ): Promise<CircleInvitation> => {
    const invitation = CircleInvitation.issue({
      id: randomUUID(),
      circleId: overrides.circleId ?? circleId,
      code: InvitationCode.generate(),
      label,
      invitedBy: originator,
      createdAt: overrides.createdAt ?? new Date(),
      // Da igual lo que se pase: al leerla, la caducidad es la de la junta.
      expiresOn: LocalDate.parse('2000-01-01'),
    });
    await repository.issue(invitation);
    return invitation;
  };

  it('la caducidad que se lee es el arranque de la junta, no lo que se guardó', async () => {
    const invitation = await issue('Mamá');

    const read = await repository.byId(circleId, invitation.id);

    expect(read!.expiresOn.toString()).toBe(STARTS_ON);
    expect(read!.code).toBe(invitation.code);
    expect(read!.label).toBe('Mamá');
    expect(read!.statusOn(LocalDate.parse('2027-02-01'))).toBe('pending');
    // Y pasada la fecha de arranque, la misma fila ya no sirve: el estado se deriva.
    expect(read!.statusOn(LocalDate.parse('2027-03-02'))).toBe('expired');
  });

  it('el código repetido lo rechaza la base, no el código de la aplicación', async () => {
    const first = await issue('Hermano');
    const twin = CircleInvitation.issue({
      id: randomUUID(),
      circleId,
      code: first.code,
      label: 'Tía Rosa',
      invitedBy: originator,
      createdAt: new Date(),
      expiresOn: LocalDate.parse(STARTS_ON),
    });

    await expect(repository.issue(twin)).rejects.toThrow(InvitationCodeTakenError);
  });

  it('un identificador de otra junta no cuela, aunque exista', async () => {
    const ajena = await issue('Vecino', { circleId: otherCircleId });

    expect(await repository.byId(circleId, ajena.id)).toBeNull();
    expect(await repository.byId(otherCircleId, ajena.id)).not.toBeNull();
    // Por código sí se encuentra sin saber la junta: es el camino del invitado (COPAYNI-162).
    expect((await repository.byCode(ajena.code))!.circleId).toBe(otherCircleId);
  });

  it('las de una junta salen de la más reciente a la más antigua', async () => {
    const listCircleId = await insertCircle();
    const vieja = await issue('Primero', {
      circleId: listCircleId,
      createdAt: new Date('2026-12-01T10:00:00Z'),
    });
    const nueva = await issue('Después', {
      circleId: listCircleId,
      createdAt: new Date('2026-12-02T10:00:00Z'),
    });

    const invitations = await repository.ofCircle(listCircleId);

    expect(invitations.map((one) => one.id)).toEqual([nueva.id, vieja.id]);
  });

  it('anular funciona una vez: la segunda llamada no finge que llegó a tiempo', async () => {
    const invitation = await issue('Prima');

    expect(await repository.revoke(invitation.id, new Date())).toBe(true);
    expect(await repository.revoke(invitation.id, new Date())).toBe(false);

    const read = await repository.byId(circleId, invitation.id);
    expect(read!.statusOn(LocalDate.parse('2027-02-01'))).toBe('revoked');
  });

  it('una invitación ya aceptada no se anula: lo impide el WHERE del UPDATE', async () => {
    const invitation = await issue('Cuñado');
    const invitado = await insertTestUser(dataSource);

    expect(await repository.accept(invitation.id, invitado, new Date())).toBe(true);
    expect(await repository.revoke(invitation.id, new Date())).toBe(false);

    const read = await repository.byId(circleId, invitation.id);
    expect(read!.statusOn(LocalDate.parse('2027-02-01'))).toBe('accepted');
    expect(read!.acceptedBy).toBe(invitado);
  });

  /*
   * La escritura que impide que un enlace reenviado meta a dos personas (COPAYNI-162). Es el
   * `WHERE` y no una lectura previa: dos peticiones simultáneas leen las dos la misma fila
   * pendiente, y solo una la escribe.
   */
  it('consumirla funciona una vez: la segunda persona con el mismo código se queda fuera', async () => {
    const invitation = await issue('Rosa');
    const rosa = await insertTestUser(dataSource);
    const ana = await insertTestUser(dataSource);

    expect(await repository.accept(invitation.id, rosa, new Date())).toBe(true);
    expect(await repository.accept(invitation.id, ana, new Date())).toBe(false);

    expect((await repository.byId(circleId, invitation.id))!.acceptedBy).toBe(rosa);
  });

  /*
   * Soltarla es lo que cumple el criterio de «se me lleva a verificar la identidad y la
   * invitación sigue válida al volver»: se consume antes de unirse, así que una unión que falla
   * tiene que devolverla a pendiente.
   */
  it('soltar la aceptación la devuelve a pendiente, y solo la suelta quien la consumió', async () => {
    const invitation = await issue('Tío');
    const rosa = await insertTestUser(dataSource);
    const ana = await insertTestUser(dataSource);
    await repository.accept(invitation.id, rosa, new Date());

    // Una llamada tardía de otra persona no suelta la aceptación ajena.
    await repository.releaseAcceptance(invitation.id, ana);
    expect((await repository.byId(circleId, invitation.id))!.acceptedBy).toBe(rosa);

    await repository.releaseAcceptance(invitation.id, rosa);
    const read = await repository.byId(circleId, invitation.id);
    expect(read!.acceptedBy).toBeNull();
    expect(read!.statusOn(LocalDate.parse('2027-02-01'))).toBe('pending');
  });

  it('rechazarla la deja sin servir, y guarda cuándo y no quién', async () => {
    const invitation = await issue('Hermana');

    expect(await repository.decline(invitation.id, new Date())).toBe(true);
    expect(await repository.decline(invitation.id, new Date())).toBe(false);

    const read = await repository.byId(circleId, invitation.id);
    expect(read!.statusOn(LocalDate.parse('2027-02-01'))).toBe('declined');
    expect(read!.declinedAt).not.toBeNull();
    expect(read!.acceptedBy).toBeNull();
  });

  /*
   * El desenlace es excluyente, y lo garantiza la restricción de la tabla: rechazada y anulada a
   * la vez no significa nada. Las tres escrituras comparten la condición, así que basta
   * comprobar que la tercera cierra las otras dos.
   */
  it('una invitación rechazada no se anula ni se consume', async () => {
    const invitation = await issue('Sobrino');
    const invitado = await insertTestUser(dataSource);
    await repository.decline(invitation.id, new Date());

    expect(await repository.revoke(invitation.id, new Date())).toBe(false);
    expect(await repository.accept(invitation.id, invitado, new Date())).toBe(false);
  });

  it('un identificador que no es un uuid se responde sin consultar', async () => {
    const invitado = await insertTestUser(dataSource);
    expect(await repository.byId(circleId, 'no-soy-un-uuid')).toBeNull();
    expect(await repository.ofCircle('no-soy-un-uuid')).toEqual([]);
    expect(await repository.revoke('no-soy-un-uuid', new Date())).toBe(false);
    expect(await repository.decline('no-soy-un-uuid', new Date())).toBe(false);
    expect(await repository.accept('no-soy-un-uuid', invitado, new Date())).toBe(false);
    // Ni con un invitado que no es un uuid, que llegaría de un token manipulado.
    expect(await repository.accept(randomUUID(), 'no-soy-un-uuid', new Date())).toBe(false);
    // El código no es un uuid: se consulta igual, y simplemente no existe.
    expect(await repository.byCode('ZZZZZZZZ')).toBeNull();
  });
});
