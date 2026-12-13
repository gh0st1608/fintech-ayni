import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { CircleMembershipEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-membership.entity';
import { CircleEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle.entity';
import { TypeOrmMemberHistory } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-member-history.repository';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const TIME_ZONE = 'America/Lima';

/**
 * El historial que decide quién puede abrir una junta (COPAYNI-153), contra PostgreSQL real.
 *
 * Tiene que probarse aquí y no en una unitaria porque lo que hay que fijar es la **consulta**: que
 * no filtre las membresías expulsadas, que traiga la cadencia de la junta, y que contar
 * expulsiones no sea lo mismo que no contar juntas terminadas (COPAYNI-163). Las tres son
 * decisiones de la SQL, y las tres cambian el permiso que se concede.
 */
describe('Historial de originación (COPAYNI-153)', () => {
  let dataSource: DataSource;
  let history: TypeOrmMemberHistory;
  let userId: string;

  beforeAll(async () => {
    dataSource = await openTestDatabase([CircleEntity, CircleMembershipEntity]);
    history = new TypeOrmMemberHistory(dataSource.getRepository(CircleEntity));
    userId = await insertTestUser(dataSource);
  }, 120_000);

  afterAll(async () => {
    await dataSource.destroy();
  });

  /** Una junta con el estado y la cadencia indicados. */
  const seedCircle = async (
    options: {
      cadence?: string;
      cycleState?: string;
    } = {},
  ): Promise<string> => {
    const circleId = randomUUID();
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state)
       VALUES ($1, 2400000, 'PEN', 12, $2, DATE '2026-01-01', $3)`,
      [circleId, options.cadence ?? 'monthly', options.cycleState ?? 'collecting'],
    );
    return circleId;
  };

  /** Una membresía del usuario en esa junta, expulsada o no. */
  const seedMembership = async (
    circleId: string,
    options: { position?: number; expelled?: boolean } = {},
  ): Promise<void> => {
    await dataSource.query(
      `INSERT INTO circle_memberships
         (circle_id, user_id, position, idempotency_key, price, expelled_at)
       VALUES ($1, $2, $3, $4, '{}'::jsonb, ${options.expelled ? 'now()' : 'NULL'})`,
      [circleId, userId, options.position ?? 1, randomUUID()],
    );
  };

  const seedInstallment = async (
    circleId: string,
    options: { period: string; status: string; paidAt?: string; position?: number },
  ): Promise<void> => {
    await dataSource.query(
      `INSERT INTO circle_installments
         (id, circle_id, user_id, position, turn, period, due_on, amount, currency, status, paid_at)
       VALUES ($1, $2, $3, $4, $4, $5::date, ($5::date + INTERVAL '4 days')::date,
               200000, 'PEN', $6, $7)`,
      [
        randomUUID(),
        circleId,
        userId,
        options.position ?? 1,
        options.period,
        options.status,
        options.paidAt ?? null,
      ],
    );
  };

  it('trae las cuotas de una membresía expulsada', async () => {
    /*
     * La prueba que justifica que esta consulta exista. `installmentHistoryOf` las excluye, y
     * reusarla aquí haría que dejar de pagar hasta ser expulsado **mejorara** el perfil: las
     * cuotas impagadas que causaron la expulsión desaparecerían del historial.
     */
    const circleId = await seedCircle();
    await seedMembership(circleId, { expelled: true });
    await seedInstallment(circleId, { period: '2026-03-01', status: 'pending' });

    const installments = await history.installmentsOf(userId, TIME_ZONE);

    expect(installments).toHaveLength(1);
    expect(installments[0]).toMatchObject({ status: 'pending', paidOn: null });
    // Y la junta expulsada no cuenta como terminada, que es la otra mitad de la regla.
    expect(await history.completedCirclesOf(userId)).toBe(0);
  });

  it('trae la cadencia de la junta de cada cuota', async () => {
    // Sin la cadencia habría que juzgar toda cuota con la gracia mensual, y una semanal pagada
    // dos días tarde contaría como pagada a tiempo pese a estar en mora.
    const weekly = await seedCircle({ cadence: 'weekly' });
    await seedInstallment(weekly, { period: '2026-04-01', status: 'paid', paidAt: '2026-04-05' });

    const installments = await history.installmentsOf(userId, TIME_ZONE);

    expect(installments.map(({ cadence }) => cadence)).toContain('weekly');
  });

  it('devuelve el día de pago en la zona de negocio, no en UTC', async () => {
    // Lima es UTC-5: un cobro a las 02:00 UTC del día 6 ocurrió el 5 para el negocio, y con la
    // gracia justa esa diferencia decide si la cuota se pagó a tiempo.
    const circleId = await seedCircle();
    await seedInstallment(circleId, {
      period: '2026-05-01',
      status: 'paid',
      paidAt: '2026-05-06T02:00:00Z',
    });

    const installments = await history.installmentsOf(userId, TIME_ZONE);
    const may = installments.find(({ period }) => period.toString() === '2026-05');

    expect(may?.paidOn?.toString()).toBe('2026-05-05');
  });

  it('las ordena del vencimiento más reciente al más antiguo', async () => {
    const dates = (await history.installmentsOf(userId, TIME_ZONE)).map(({ dueOn }) =>
      dueOn.toString(),
    );

    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('una junta terminada sin expulsión sí cuenta', async () => {
    const finished = await seedCircle({ cycleState: 'finished' });
    await seedMembership(finished, { position: 2 });

    expect(await history.completedCirclesOf(userId)).toBe(1);
  });

  it('cuenta las expulsiones esté la junta terminada o en curso (COPAYNI-163)', async () => {
    /*
     * La junta de la primera prueba sigue en curso y su expulsión cuenta igual: lo que la puerta
     * de originar mide es que ocurrió, no en qué estado quedó la junta. Por eso la consulta no se
     * une a `circles`, y esta prueba es la que lo fija.
     */
    expect(await history.expulsionsOf(userId)).toBe(1);

    const finished = await seedCircle({ cycleState: 'finished' });
    await seedMembership(finished, { position: 3, expelled: true });

    expect(await history.expulsionsOf(userId)).toBe(2);
    // Y esa junta terminada no se le cuenta como terminada: lo echaron antes del final. Es lo que
    // hace que las dos consultas no sean la misma con el signo cambiado.
    expect(await history.completedCirclesOf(userId)).toBe(1);
  });

  it('un usuario sin historial no es un error', async () => {
    // Llega aquí cualquier id autenticado, incluido uno que no es un uuid.
    expect(await history.installmentsOf('no-es-un-uuid', TIME_ZONE)).toEqual([]);
    expect(await history.installmentsOf(randomUUID(), TIME_ZONE)).toEqual([]);
    expect(await history.expulsionsOf('no-es-un-uuid')).toBe(0);
    expect(await history.expulsionsOf(randomUUID())).toBe(0);
  });
});
