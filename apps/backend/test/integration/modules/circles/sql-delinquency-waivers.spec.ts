import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { SqlDelinquencyQuery } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-delinquency.query';
import { SqlDelinquencyWaivers } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-delinquency-waivers';
import { Money } from '@src/shared/domain/value-objects/money';
import { openTestDatabase, insertTestUser } from '@test/support/test-database';

const pen = (amount: number) => Money.of(amount, 'PEN');
const TODAY = new Date().toISOString().slice(0, 10);

/**
 * Condonaciones del cargo por mora contra PostgreSQL (COPAYNI-143).
 *
 * La vista de deudas es una sola y otros archivos también insertan expulsiones, así que del total
 * por moneda se compara **lo que cambió**, no el valor absoluto.
 */
describe('SqlDelinquencyWaivers', () => {
  let dataSource: DataSource;
  let waivers: SqlDelinquencyWaivers;
  let query: SqlDelinquencyQuery;

  beforeAll(async () => {
    dataSource = await openTestDatabase([]);
    waivers = new SqlDelinquencyWaivers(dataSource);
    query = new SqlDelinquencyQuery(dataSource);
  });

  afterAll(() => dataSource.destroy());

  /** Una expulsión con deuda y una propuesta aprobada lista para registrar su condonación. */
  async function seed(lateFee = 9_000): Promise<{ expulsionId: string; approvalId: string }> {
    const userId = await insertTestUser(dataSource);
    const circleId = randomUUID();
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state)
       VALUES ($1, 600000, 'PEN', 6, '2027-01-01', 'contributing')`,
      [circleId],
    );
    const expulsionId = randomUUID();
    await dataSource.query(
      `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
         overdue_amount, late_fee_amount, currency)
       VALUES ($1, $2, $3, 2, date_trunc('month', $4::date), $4::date, 300000, $5, 'PEN')`,
      [expulsionId, circleId, userId, TODAY, lateFee],
    );
    return { expulsionId, approvalId: await insertApproval(expulsionId) };
  }

  async function insertApproval(expulsionId: string): Promise<string> {
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO staff_approvals (id, action, payload, status, proposed_by, proposed_at,
         expires_at, decided_by, decided_by_email, decided_at)
       VALUES ($1, 'delinquency.late_fee_waiver', $2::jsonb, 'approved', 'ana', now(),
               now() + interval '72 hours', 'luis', 'luis@ayni.pe', now())`,
      [approvalId, JSON.stringify({ expulsionId })],
    );
    return approvalId;
  }

  const pendingPen = async (): Promise<number> => {
    const page = await query.list({
      view: 'debts',
      today: TODAY,
      graceDays: 3,
      limit: 1,
      cursor: null,
    });
    return page.pending.find(({ currency }) => currency === 'PEN')?.amount ?? 0;
  };

  it('registra la condonación con su motivo y su aprobador', async () => {
    const { expulsionId, approvalId } = await seed();
    const waiver = await waivers.record({
      expulsionId,
      approvalId,
      amount: pen(6_000),
      reasonCode: 'gateway_failure',
      note: 'Timeout de la pasarela',
    });
    expect(waiver).toMatchObject({
      expulsionId,
      approvalId,
      amount: pen(6_000),
      reasonCode: 'gateway_failure',
      note: 'Timeout de la pasarela',
      approvedBy: 'luis@ayni.pe',
    });
    await expect(waivers.waivedFor(expulsionId)).resolves.toEqual(pen(6_000));
    await expect(waivers.listFor(expulsionId)).resolves.toEqual([waiver]);
  });

  it('una aprobación produce una sola condonación, aunque se reintente', async () => {
    const { expulsionId, approvalId } = await seed();
    const first = await waivers.record({
      expulsionId,
      approvalId,
      amount: pen(9_000),
      reasonCode: 'ayni_error',
      note: null,
    });
    // El reintento devuelve la que ya había: la idempotencia es del índice único, no de una
    // lectura previa, así que tampoco la duplican dos aprobaciones simultáneas.
    const retry = await waivers.record({
      expulsionId,
      approvalId,
      amount: pen(9_000),
      reasonCode: 'ayni_error',
      note: null,
    });
    expect(retry).toEqual(first);
    await expect(waivers.listFor(expulsionId)).resolves.toHaveLength(1);
    await expect(waivers.waivedFor(expulsionId)).resolves.toEqual(pen(9_000));
  });

  it('acumula condonaciones parciales de la misma deuda, de la más reciente', async () => {
    const { expulsionId, approvalId } = await seed();
    await waivers.record({
      expulsionId,
      approvalId,
      amount: pen(4_000),
      reasonCode: 'goodwill',
      note: null,
    });
    const second = await waivers.record({
      expulsionId,
      approvalId: await insertApproval(expulsionId),
      amount: pen(2_000),
      reasonCode: 'legal_resolution',
      note: null,
    });
    await expect(waivers.waivedFor(expulsionId)).resolves.toEqual(pen(6_000));
    const listed = await waivers.listFor(expulsionId);
    expect(listed).toHaveLength(2);
    expect(listed[0]).toEqual(second);
  });

  it('sin condonaciones no devuelve cero sino nada, y un id que no es uuid no consulta', async () => {
    const { expulsionId } = await seed();
    await expect(waivers.waivedFor(expulsionId)).resolves.toBeNull();
    await expect(waivers.listFor(expulsionId)).resolves.toEqual([]);
    await expect(waivers.waivedFor('no-es-uuid')).resolves.toBeNull();
    await expect(waivers.listFor('no-es-uuid')).resolves.toEqual([]);
  });

  it('la vista de deudas descuenta lo condonado del total pendiente', async () => {
    const { expulsionId, approvalId } = await seed();
    const before = await pendingPen();
    await waivers.record({
      expulsionId,
      approvalId,
      amount: pen(9_000),
      reasonCode: 'gateway_failure',
      note: null,
    });
    // La fila sigue mostrando el cargo que la regla aplicó; lo que baja es lo que queda por cobrar.
    expect(before - (await pendingPen())).toBe(9_000);
  });
});
