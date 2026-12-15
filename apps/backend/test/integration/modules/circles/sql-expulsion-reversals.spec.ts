import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { TurnAlreadyTakenError } from '@src/modules/circles/application/ports/expulsion-reversals.port';
import { retentionReturnedTransaction } from '@src/modules/circles/domain/services/expulsion-reversal';
import { SqlDelinquencyQuery } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-delinquency.query';
import { SqlExpulsionReversals } from '@src/modules/circles/infrastructure/persistence/typeorm/sql-expulsion-reversals';
import { Money } from '@src/shared/domain/value-objects/money';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

const pen = (amount: number): Money => Money.of(amount, 'PEN');
const TODAY = new Date().toISOString().slice(0, 10);

/**
 * Reversión de expulsiones contra PostgreSQL (COPAYNI-146).
 *
 * Lo que se comprueba aquí y no en las unitarias es la atomicidad de los cuatro efectos y el
 * límite del turno, que lo impone un único parcial de la base y no una lectura previa.
 */
describe('SqlExpulsionReversals', () => {
  let dataSource: DataSource;
  let reversals: SqlExpulsionReversals;
  let query: SqlDelinquencyQuery;

  beforeAll(async () => {
    dataSource = await openTestDatabase([]);
    reversals = new SqlExpulsionReversals(dataSource);
    query = new SqlDelinquencyQuery(dataSource);
  });

  afterAll(() => dataSource.destroy());

  interface Seeded {
    expulsionId: string;
    approvalId: string;
    circleId: string;
    userId: string;
    installmentId: string;
  }

  /** Una junta en curso con una expulsión del turno 2 por una cuota impaga de 100 000. */
  async function seed(overrides: { retention?: number } = {}): Promise<Seeded> {
    const userId = await insertTestUser(dataSource);
    const circleId = randomUUID();
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state)
       VALUES ($1, 600000, 'PEN', 6, '2027-01-01', 'contributing')`,
      [circleId],
    );
    await dataSource.query(
      `INSERT INTO circle_memberships
         (id, circle_id, user_id, position, idempotency_key, expelled_at, price)
       VALUES ($1, $2, $3, 2, $4, now(), '{"currency":"PEN","type":"fastest_payout","fee":20000,"discount":0,"adminFee":0,"netPayout":580000,"installments":[100000,100000,100000,100000,100000,100000],"retention":60000}'::jsonb)`,
      [randomUUID(), circleId, userId, randomUUID()],
    );
    const installmentId = randomUUID();
    await dataSource.query(
      `INSERT INTO circle_installments (id, circle_id, user_id, position, turn, period, due_on,
         amount, currency, status)
       VALUES ($1, $2, $3, 2, 2, date_trunc('month', $4::date), $4::date, 100000, 'PEN',
               'defaulted')`,
      [installmentId, circleId, userId, TODAY],
    );
    const expulsionId = randomUUID();
    await dataSource.query(
      `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
         overdue_amount, late_fee_amount, currency, paid_amount, refund_amount)
       VALUES ($1, $2, $3, 2, date_trunc('month', $4::date), $4::date, 100000, 5000, 'PEN',
               200000, 190000)`,
      [expulsionId, circleId, userId, TODAY],
    );
    const retention = overrides.retention;
    if (retention) {
      // Lo que la expulsión movió al fondo cuando la persona ya había cobrado su pozo. Va en una
      // sola transacción porque la suma cero se comprueba al cerrarla.
      const key = `retention_to_fund:${circleId}:${userId}`;
      await dataSource.transaction(async (manager) => {
        await manager.query(
          `INSERT INTO ledger_transactions (key, kind, circle_id) VALUES ($1, 'retention_to_fund', $2)`,
          [key, circleId],
        );
        await manager.query(
          `INSERT INTO ledger_entries (transaction_key, account, user_id, amount, currency)
           VALUES ($1, 'retention_held', $2, $3, 'PEN'), ($1, 'guarantee_fund', NULL, $4, 'PEN')`,
          [key, userId, -retention, retention],
        );
      });
    }
    return {
      expulsionId,
      circleId,
      userId,
      installmentId,
      approvalId: await insertApproval(expulsionId),
    };
  }

  async function insertApproval(expulsionId: string): Promise<string> {
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO staff_approvals (id, action, payload, status, proposed_by, proposed_at,
         expires_at, decided_by, decided_by_email, decided_at)
       VALUES ($1, 'delinquency.expulsion_reversal', $2::jsonb, 'approved', 'ana', now(),
               now() + interval '72 hours', 'luis', 'luis@ayni.pe', now())`,
      [approvalId, JSON.stringify({ expulsionId })],
    );
    return approvalId;
  }

  const input = (seeded: Seeded) => ({
    expulsionId: seeded.expulsionId,
    approvalId: seeded.approvalId,
    installmentId: seeded.installmentId,
    reasonCode: 'gateway_outage' as const,
    note: 'Caída de la pasarela: ticket INC-4821',
  });

  const stateOf = async (seeded: Seeded) => {
    const [row] = await dataSource.query<
      {
        reverted_at: Date | null;
        expelled_at: Date | null;
        status: string;
      }[]
    >(
      `SELECT e.reverted_at, m.expelled_at, i.status
         FROM circle_expulsions e
         JOIN circle_memberships m ON m.circle_id = e.circle_id AND m.user_id = e.user_id
         JOIN circle_installments i ON i.id = $2::uuid
        WHERE e.id = $1::uuid`,
      [seeded.expulsionId, seeded.installmentId],
    );
    return row;
  };

  const fundEntries = (circleId: string, userId: string) =>
    dataSource.query<{ account: string; amount: string }[]>(
      `SELECT account, amount::text AS amount FROM ledger_entries
        WHERE transaction_key = $1 ORDER BY account`,
      [`retention_returned:${circleId}:${userId}`],
    );

  it('deshace los cuatro efectos en una sola transacción', async () => {
    const seeded = await seed();

    const { reversal, applied } = await reversals.record(input(seeded), null);

    expect(applied).toBe(true);
    expect(reversal).toMatchObject({
      expulsionId: seeded.expulsionId,
      approvalId: seeded.approvalId,
      installmentId: seeded.installmentId,
      reasonCode: 'gateway_outage',
      note: 'Caída de la pasarela: ticket INC-4821',
      retentionReturned: null,
      approvedBy: 'luis@ayni.pe',
    });
    const state = await stateOf(seeded);
    // La expulsión queda en el historial marcada, el miembro vuelve con su turno y la cuota
    // vuelve a cobrable.
    expect(state?.reverted_at).not.toBeNull();
    expect(state?.expelled_at).toBeNull();
    expect(state?.status).toBe('overdue');
    await expect(reversals.listFor(seeded.expulsionId)).resolves.toEqual([reversal]);
  });

  it('la deuda deja de contar y de bloquear', async () => {
    const seeded = await seed();
    const before = await query.debt(seeded.expulsionId);
    expect(before?.revertedAt).toBeNull();

    await reversals.record(input(seeded), null);

    const after = await query.debt(seeded.expulsionId);
    // La deuda original se sigue viendo entera: lo que cambia es que ya no se cobra.
    expect(after?.overdue).toEqual(pen(100_000));
    expect(after?.revertedAt).not.toBeNull();
    const [open] = await dataSource.query<{ count: string }[]>(
      `SELECT count(*)::text AS count FROM circle_expulsions
        WHERE user_id = $1::uuid AND settled_at IS NULL AND written_off_at IS NULL
          AND reverted_at IS NULL`,
      [seeded.userId],
    );
    expect(open?.count).toBe('0');
  });

  it('a quien ya había cobrado le devuelve la retención con su asiento', async () => {
    const seeded = await seed({ retention: 60_000 });

    const { reversal } = await reversals.record(
      input(seeded),
      retentionReturnedTransaction({
        circleId: seeded.circleId,
        userId: seeded.userId,
        retention: pen(60_000),
      }),
    );

    expect(reversal.retentionReturned).toEqual(pen(60_000));
    await expect(fundEntries(seeded.circleId, seeded.userId)).resolves.toEqual([
      { account: 'guarantee_fund', amount: '-60000' },
      { account: 'retention_held', amount: '60000' },
    ]);
  });

  it('reintentar la misma aprobación no deshace nada dos veces', async () => {
    // El riesgo no es la fila de más: es devolver la retención otra vez.
    const seeded = await seed({ retention: 60_000 });
    const retention = retentionReturnedTransaction({
      circleId: seeded.circleId,
      userId: seeded.userId,
      retention: pen(60_000),
    });
    const first = await reversals.record(input(seeded), retention);

    const retry = await reversals.record(input(seeded), retention);

    expect(retry.reversal).toEqual(first.reversal);
    expect(retry.applied).toBe(false);
    await expect(reversals.listFor(seeded.expulsionId)).resolves.toHaveLength(1);
    await expect(fundEntries(seeded.circleId, seeded.userId)).resolves.toHaveLength(2);
  });

  it('con el turno ya tomado no aplica nada y lo dice', async () => {
    // Lo impide el único parcial de la posición, no una lectura previa: entre comprobar y
    // escribir cabe que alguien lo tome.
    const seeded = await seed();
    const other = await insertTestUser(dataSource);
    await dataSource.query(
      `INSERT INTO circle_memberships
         (id, circle_id, user_id, position, idempotency_key, price)
       VALUES ($1, $2, $3, 2, $4, '{"currency":"PEN","type":"fastest_payout","fee":20000,"discount":0,"adminFee":0,"netPayout":580000,"installments":[100000,100000,100000,100000,100000,100000],"retention":60000}'::jsonb)`,
      [randomUUID(), seeded.circleId, other, randomUUID()],
    );

    await expect(reversals.record(input(seeded), null)).rejects.toBeInstanceOf(
      TurnAlreadyTakenError,
    );

    const state = await stateOf(seeded);
    // Nada queda aplicado: ni la marca, ni la cuota, ni la fila de la reversión.
    expect(state?.reverted_at).toBeNull();
    expect(state?.expelled_at).not.toBeNull();
    expect(state?.status).toBe('defaulted');
    await expect(reversals.listFor(seeded.expulsionId)).resolves.toEqual([]);
  });

  it('la base no deja dos reversiones de la misma expulsión', async () => {
    const seeded = await seed();
    await reversals.record(input(seeded), null);

    await expect(
      reversals.record(
        { ...input(seeded), approvalId: await insertApproval(seeded.expulsionId) },
        null,
      ),
    ).rejects.toThrow();
    await expect(reversals.listFor(seeded.expulsionId)).resolves.toHaveLength(1);
  });

  it('sin reversiones no hay lista, y un id que no es uuid no consulta', async () => {
    const { expulsionId } = await seed();
    await expect(reversals.listFor(expulsionId)).resolves.toEqual([]);
    await expect(reversals.listFor('no-es-uuid')).resolves.toEqual([]);
  });
});
