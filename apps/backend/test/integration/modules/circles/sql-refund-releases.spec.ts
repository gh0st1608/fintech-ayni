import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { SqlDelinquencyQuery } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-delinquency.query';
import { SqlRefundReleases } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-refund-releases';
import { refundPaidTransaction } from '@src/modules/circles/domain/services/period-settlement';
import { Money } from '@src/shared/domain/value-objects/money';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const pen = (amount: number): Money => Money.of(amount, 'PEN');
const TODAY = new Date().toISOString().slice(0, 10);

/**
 * Liberación de devoluciones retenidas contra PostgreSQL (COPAYNI-145).
 *
 * Lo que se comprueba aquí y no en las unitarias es la idempotencia de verdad: el único sobre la
 * aprobación y la condición del `UPDATE`, que son lo que impide pagar dos veces una transferencia.
 */
describe('SqlRefundReleases', () => {
  let dataSource: DataSource;
  let releases: SqlRefundReleases;
  let query: SqlDelinquencyQuery;

  beforeAll(async () => {
    dataSource = await openTestDatabase([]);
    releases = new SqlRefundReleases(dataSource);
    query = new SqlDelinquencyQuery(dataSource);
  });

  afterAll(() => dataSource.destroy());

  interface Seeded {
    expulsionId: string;
    approvalId: string;
    circleId: string;
    userId: string;
  }

  /** Una expulsión de junta cerrada, con deuda viva y devolución de 380 000 retenida. */
  async function seed(overrides: { frozen?: boolean; paid?: boolean } = {}): Promise<Seeded> {
    const { frozen = true, paid = false } = overrides;
    const userId = await insertTestUser(dataSource);
    const circleId = randomUUID();
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state)
       VALUES ($1, 600000, 'PEN', 6, '2027-01-01', 'finished')`,
      [circleId],
    );
    const expulsionId = randomUUID();
    await dataSource.query(
      `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
         overdue_amount, late_fee_amount, currency, paid_amount, refund_amount,
         refund_frozen_at, refunded_at)
       VALUES ($1, $2, $3, 2, date_trunc('month', $4::date), $4::date, 300000, 9000, 'PEN',
               400000, 380000, $5, $6)`,
      [expulsionId, circleId, userId, TODAY, frozen ? new Date() : null, paid ? new Date() : null],
    );
    return { expulsionId, circleId, userId, approvalId: await insertApproval(expulsionId) };
  }

  async function insertApproval(expulsionId: string): Promise<string> {
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO staff_approvals (id, action, payload, status, proposed_by, proposed_at,
         expires_at, decided_by, decided_by_email, decided_at)
       VALUES ($1, 'delinquency.refund_release', $2::jsonb, 'approved', 'ana', now(),
               now() + interval '72 hours', 'luis', 'luis@ayni.pe', now())`,
      [approvalId, JSON.stringify({ expulsionId })],
    );
    return approvalId;
  }

  const payment =
    ({ circleId, userId }: Seeded) =>
    (refund: Money) =>
      refundPaidTransaction({ circleId, userId, refund });

  const refundState = async (expulsionId: string) => {
    const [row] = await dataSource.query<{ refunded_at: Date | null }[]>(
      'SELECT refunded_at FROM circle_expulsions WHERE id = $1::uuid',
      [expulsionId],
    );
    return row?.refunded_at ?? null;
  };

  const entriesOf = async (circleId: string, userId: string) =>
    dataSource.query<{ account: string; amount: string }[]>(
      `SELECT e.account, e.amount::text AS amount
         FROM ledger_entries e
         JOIN ledger_transactions t ON t.key = e.transaction_key
        WHERE t.key = $1 ORDER BY e.account`,
      [`refund_paid:${circleId}:${userId}`],
    );

  it('registra la liberación, da la devolución por pagada y asienta el pago, todo junto', async () => {
    const seeded = await seed();
    const { release, toPay } = await releases.record(
      {
        expulsionId: seeded.expulsionId,
        approvalId: seeded.approvalId,
        amount: pen(380_000),
        reasonCode: 'debt_written_off',
        note: 'La deuda se cerró por quita',
      },
      payment(seeded),
    );

    expect(release).toMatchObject({
      expulsionId: seeded.expulsionId,
      approvalId: seeded.approvalId,
      amount: pen(380_000),
      reasonCode: 'debt_written_off',
      note: 'La deuda se cerró por quita',
      approvedBy: 'luis@ayni.pe',
    });
    expect(toPay).toEqual(pen(380_000));
    await expect(refundState(seeded.expulsionId)).resolves.not.toBeNull();
    await expect(entriesOf(seeded.circleId, seeded.userId)).resolves.toEqual([
      { account: 'external', amount: '380000' },
      { account: 'refunds_payable', amount: '-380000' },
    ]);
    await expect(releases.listFor(seeded.expulsionId)).resolves.toEqual([release]);
  });

  it('reintentar la misma aprobación devuelve la liberación que había y no paga otra vez', async () => {
    // Es el riesgo del ticket: el reintento acaba en una transferencia real, no en una fila más.
    const seeded = await seed();
    const input = {
      expulsionId: seeded.expulsionId,
      approvalId: seeded.approvalId,
      amount: pen(380_000),
      reasonCode: 'gateway_failure' as const,
      note: null,
    };
    const first = await releases.record(input, payment(seeded));
    const paidAt = await refundState(seeded.expulsionId);

    const retry = await releases.record(input, payment(seeded));

    expect(retry.release).toEqual(first.release);
    // La segunda vez no hay nada que transferir, y la fecha de pago sigue siendo la primera.
    expect(retry.toPay).toBeNull();
    await expect(refundState(seeded.expulsionId)).resolves.toEqual(paidAt);
    await expect(releases.listFor(seeded.expulsionId)).resolves.toHaveLength(1);
    await expect(entriesOf(seeded.circleId, seeded.userId)).resolves.toHaveLength(2);
  });

  it('si el cobro de la deuda ya pagó la devolución, la liberación queda registrada sin pagar', async () => {
    // COPAYNI-170 libera sola al saldar; la excepción puede llegar un segundo tarde.
    const seeded = await seed({ paid: true });

    const { release, toPay } = await releases.record(
      {
        expulsionId: seeded.expulsionId,
        approvalId: seeded.approvalId,
        amount: pen(380_000),
        reasonCode: 'legal_resolution',
        note: null,
      },
      payment(seeded),
    );

    expect(release.amount).toEqual(pen(380_000));
    expect(toPay).toBeNull();
    await expect(entriesOf(seeded.circleId, seeded.userId)).resolves.toEqual([]);
  });

  it('una devolución que no está retenida no se paga desde aquí', async () => {
    const seeded = await seed({ frozen: false });

    const { toPay } = await releases.record(
      {
        expulsionId: seeded.expulsionId,
        approvalId: seeded.approvalId,
        amount: pen(380_000),
        reasonCode: 'ayni_error',
        note: null,
      },
      payment(seeded),
    );

    expect(toPay).toBeNull();
    await expect(refundState(seeded.expulsionId)).resolves.toBeNull();
    await expect(entriesOf(seeded.circleId, seeded.userId)).resolves.toEqual([]);
  });

  it('la base no deja dos liberaciones de la misma devolución', async () => {
    // El único por expulsión es el cinturón del flujo: una devolución se paga entera y una vez.
    const seeded = await seed();
    await releases.record(
      {
        expulsionId: seeded.expulsionId,
        approvalId: seeded.approvalId,
        amount: pen(380_000),
        reasonCode: 'debt_written_off',
        note: null,
      },
      payment(seeded),
    );

    await expect(
      releases.record(
        {
          expulsionId: seeded.expulsionId,
          approvalId: await insertApproval(seeded.expulsionId),
          amount: pen(380_000),
          reasonCode: 'debt_written_off',
          note: null,
        },
        payment(seeded),
      ),
    ).rejects.toThrow();
    await expect(releases.listFor(seeded.expulsionId)).resolves.toHaveLength(1);
  });

  it('el detalle de la deuda deja de verla retenida en cuanto se libera', async () => {
    const seeded = await seed();
    const before = await query.debt(seeded.expulsionId);
    expect(before).toMatchObject({ refundedAt: null });
    expect(before?.refundFrozenAt).not.toBeNull();

    await releases.record(
      {
        expulsionId: seeded.expulsionId,
        approvalId: seeded.approvalId,
        amount: pen(380_000),
        reasonCode: 'settlement_agreement',
        note: null,
      },
      payment(seeded),
    );

    const after = await query.debt(seeded.expulsionId);
    expect(after?.refundedAt).not.toBeNull();
    expect(after?.cycleState).toBe('finished');
  });

  it('sin liberaciones no hay lista, y un id que no es uuid no consulta', async () => {
    const { expulsionId } = await seed();
    await expect(releases.listFor(expulsionId)).resolves.toEqual([]);
    await expect(releases.listFor('no-es-uuid')).resolves.toEqual([]);
  });
});
