import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { SqlDebtWriteOffs } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-debt-writeoffs';
import { SqlDelinquencyQuery } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-delinquency.query';
import { Money } from '@src/shared/domain/value-objects/money';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const pen = (amount: number): Money => Money.of(amount, 'PEN');
const TODAY = new Date().toISOString().slice(0, 10);

/**
 * Quitas de deuda contra PostgreSQL (COPAYNI-144).
 *
 * La vista de deudas es una sola y otros archivos también insertan expulsiones, así que de los
 * totales por moneda se compara **lo que cambió**, no el valor absoluto.
 */
describe('SqlDebtWriteOffs', () => {
  let dataSource: DataSource;
  let writeOffs: SqlDebtWriteOffs;
  let query: SqlDelinquencyQuery;

  beforeAll(async () => {
    dataSource = await openTestDatabase([]);
    writeOffs = new SqlDebtWriteOffs(dataSource);
    query = new SqlDelinquencyQuery(dataSource);
  });

  afterAll(() => dataSource.destroy());

  /** Una expulsión con 300 000 de capital y 9 000 de cargo, y una propuesta ya aprobada. */
  async function seed(): Promise<{ expulsionId: string; approvalId: string }> {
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
       VALUES ($1, $2, $3, 2, date_trunc('month', $4::date), $4::date, 300000, 9000, 'PEN')`,
      [expulsionId, circleId, userId, TODAY],
    );
    return { expulsionId, approvalId: await insertApproval(expulsionId) };
  }

  async function insertApproval(expulsionId: string): Promise<string> {
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO staff_approvals (id, action, payload, status, proposed_by, proposed_at,
         expires_at, decided_by, decided_by_email, decided_at)
       VALUES ($1, 'delinquency.debt_writeoff', $2::jsonb, 'approved', 'ana', now(),
               now() + interval '72 hours', 'luis', 'luis@ayni.pe', now())`,
      [approvalId, JSON.stringify({ expulsionId })],
    );
    return approvalId;
  }

  const totalsPen = async (): Promise<{ pending: number; writtenOff: number }> => {
    const page = await query.list({
      view: 'debts',
      today: TODAY,
      graceDays: 3,
      limit: 1,
      cursor: null,
    });
    return {
      pending: page.pending.find(({ currency }) => currency === 'PEN')?.amount ?? 0,
      writtenOff: page.writtenOff.find(({ currency }) => currency === 'PEN')?.amount ?? 0,
    };
  };

  const isClosed = async (expulsionId: string): Promise<boolean> => {
    const [row] = await dataSource.query<{ written_off_at: Date | null }[]>(
      'SELECT written_off_at FROM circle_expulsions WHERE id = $1::uuid',
      [expulsionId],
    );
    return row?.written_off_at !== null;
  };

  it('registra la quita con su motivo y su aprobador, sin cerrar una deuda que sigue con saldo', async () => {
    const { expulsionId, approvalId } = await seed();
    const { writeOff, closedDebt } = await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(100_000),
      reasonCode: 'cost_exceeds_debt',
      note: 'Gestionarlo cuesta más que la deuda',
    });
    expect(writeOff).toMatchObject({
      expulsionId,
      approvalId,
      amount: pen(100_000),
      reasonCode: 'cost_exceeds_debt',
      note: 'Gestionarlo cuesta más que la deuda',
      approvedBy: 'luis@ayni.pe',
    });
    expect(closedDebt).toBe(false);
    await expect(isClosed(expulsionId)).resolves.toBe(false);
    await expect(writeOffs.writtenOffFor(expulsionId)).resolves.toEqual(pen(100_000));
    await expect(writeOffs.listFor(expulsionId)).resolves.toEqual([writeOff]);
  });

  it('la quita que cubre el saldo cierra la deuda en la misma transacción', async () => {
    const { expulsionId, approvalId } = await seed();
    const { closedDebt } = await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(309_000),
      reasonCode: 'unlocatable',
      note: null,
    });
    expect(closedDebt).toBe(true);
    await expect(isClosed(expulsionId)).resolves.toBe(true);
  });

  it('una aprobación produce una sola quita, aunque se reintente, y no vuelve a cerrar nada', async () => {
    const { expulsionId, approvalId } = await seed();
    const first = await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(309_000),
      reasonCode: 'legal_resolution',
      note: null,
    });
    // El reintento devuelve la que ya había: la idempotencia es del índice único, no de una
    // lectura previa, así que tampoco la duplican dos aprobaciones simultáneas.
    const retry = await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(309_000),
      reasonCode: 'legal_resolution',
      note: null,
    });
    expect(retry.writeOff).toEqual(first.writeOff);
    // Sigue informando el estado de la deuda, que es cerrada, aunque este intento no la cerrara.
    expect(retry.closedDebt).toBe(true);
    await expect(writeOffs.listFor(expulsionId)).resolves.toHaveLength(1);
    await expect(writeOffs.writtenOffFor(expulsionId)).resolves.toEqual(pen(309_000));
  });

  it('acumula quitas parciales de la misma deuda y cierra con la que completa el saldo', async () => {
    const { expulsionId, approvalId } = await seed();
    const first = await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(200_000),
      reasonCode: 'settlement_agreement',
      note: null,
    });
    expect(first.closedDebt).toBe(false);
    const second = await writeOffs.record({
      expulsionId,
      approvalId: await insertApproval(expulsionId),
      amount: pen(109_000),
      reasonCode: 'settlement_agreement',
      note: null,
    });
    expect(second.closedDebt).toBe(true);
    await expect(writeOffs.writtenOffFor(expulsionId)).resolves.toEqual(pen(309_000));
    const listed = await writeOffs.listFor(expulsionId);
    expect(listed).toHaveLength(2);
    expect(listed[0]).toEqual(second.writeOff);
  });

  it('lo condonado también cuenta para cerrar la deuda', async () => {
    // COPAYNI-143 y COPAYNI-144 se suman: con 9 000 de cargo condonado, quitar el capital basta.
    const { expulsionId, approvalId } = await seed();
    await dataSource.query(
      `INSERT INTO delinquency_waivers (expulsion_id, approval_id, amount, currency, reason_code)
       VALUES ($1::uuid, $2::uuid, 9000, 'PEN', 'gateway_failure')`,
      [expulsionId, await insertApproval(expulsionId)],
    );
    const { closedDebt } = await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(300_000),
      reasonCode: 'unlocatable',
      note: null,
    });
    expect(closedDebt).toBe(true);
  });

  it('sin quitas no devuelve cero sino nada, y un id que no es uuid no consulta', async () => {
    const { expulsionId } = await seed();
    await expect(writeOffs.writtenOffFor(expulsionId)).resolves.toBeNull();
    await expect(writeOffs.listFor(expulsionId)).resolves.toEqual([]);
    await expect(writeOffs.writtenOffFor('no-es-uuid')).resolves.toBeNull();
    await expect(writeOffs.listFor('no-es-uuid')).resolves.toEqual([]);
  });

  it('la vista de deudas baja el pendiente y suma la quita a su total propio', async () => {
    const { expulsionId, approvalId } = await seed();
    const before = await totalsPen();
    await writeOffs.record({
      expulsionId,
      approvalId,
      amount: pen(150_000),
      reasonCode: 'cost_exceeds_debt',
      note: null,
    });
    const after = await totalsPen();
    // La fila sigue mostrando la deuda que se registró al expulsar; lo que cambia es el neto.
    expect(before.pending - after.pending).toBe(150_000);
    expect(after.writtenOff - before.writtenOff).toBe(150_000);
  });
});
