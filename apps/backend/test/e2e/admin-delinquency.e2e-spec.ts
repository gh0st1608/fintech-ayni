import './support/cycle-payments';
import './support/dev-staff-auth';
import './support/high-rate-limit';

import { randomUUID } from 'node:crypto';

import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { type StaffRole } from '@src/shared/application/ports/staff-authenticator.port';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { createTestApp } from '@test/support/create-test-app';
import { seededPrice } from '@test/support/seed-membership-price';

/** La forma del desglose que devuelve `GET /admin/v1/delinquency/debts/:id` (COPAYNI-142). */
interface DebtDetailBody {
  member: { name: string | null };
  settledAt: string | null;
  total: { amount: number; currency: string };
  breakdown: {
    overdue: { turn: number; label: string; dueOn: string; lateFee: unknown }[];
    upcoming: { turn: number; lateFee: unknown }[];
    overdueSubtotal: { amount: number };
    upcomingSubtotal: { amount: number };
    principal: { amount: number };
    lateFee: { amount: number; currency: string };
    retention: { amount: number };
    total: { amount: number; currency: string };
  } | null;
  waived: { amount: number; currency: string };
  writtenOff: { amount: number; currency: string };
  outstanding: { amount: number; currency: string };
  closedByWriteOff: boolean;
  paid: { amount: number } | null;
  refund: { amount: number } | null;
  frozenRefund: { amount: number; currency: string } | null;
  waivers: {
    amount: { amount: number; currency: string };
    reasonCode: string;
    note: string | null;
    approvedBy: string | null;
  }[];
  refundReleases: {
    amount: { amount: number; currency: string };
    reasonCode: string;
    note: string | null;
    approvedBy: string | null;
  }[];
  writeOffs: {
    amount: { amount: number; currency: string };
    reasonCode: string;
    note: string | null;
    approvedBy: string | null;
  }[];
  revertedAt: string | null;
  reversible: { can: boolean; blockedBy: string | null };
  expulsionReversals: {
    installmentId: string;
    reasonCode: string;
    note: string | null;
    retentionReturned: { amount: number; currency: string } | null;
    approvedBy: string | null;
  }[];
}

const TODAY = LocalDate.fromDate(new Date(), 'America/Lima').toString();
const day = (offset: number): string => {
  const date = new Date(`${TODAY}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

/** Mora en el back-office (COPAYNI-94). */
describe('API del back-office: mora', () => {
  let app: NestExpressApplication;
  let database: DataSource;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({ verifier: null });
    database = app.get(DataSource);
  });

  afterAll(() => app.close());

  async function session(roles: StaffRole[]): Promise<{ token: string; email: string }> {
    const email = `${randomUUID()}@ayni.local`;
    const response = await http().post('/admin/v1/dev/sessions').send({ email, roles }).expect(201);
    return { token: response.body.data.accessToken as string, email };
  }

  async function staff(roles: StaffRole[]): Promise<string> {
    return (await session(roles)).token;
  }

  /** Una junta con una cuota en gracia (Rosa) y un expulsado con deuda y devolución (Luis). */
  async function seed(): Promise<{ installmentId: string; expulsionId: string; circleId: string }> {
    const circleId = randomUUID();
    const rosa = randomUUID();
    const luis = randomUUID();
    for (const [id, name] of [
      [rosa, 'Rosa'],
      [luis, 'Luis'],
    ] as const) {
      await database.query(
        `INSERT INTO users (id, email, status, first_name, last_name)
         VALUES ($1, $2, 'active', $3, 'Quispe')`,
        [id, `${id}@mail.com`, name],
      );
    }
    await database.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state)
       VALUES ($1, 600000, 'PEN', 6, '2026-11-01', 'contributing')`,
      [circleId],
    );
    await database.query(
      `INSERT INTO circle_memberships
         (id, circle_id, user_id, position, idempotency_key, expelled_at, price)
       VALUES ($1, $2, $3, 1, $4, NULL, $8), ($5, $2, $6, 2, $7, now(), $9)`,
      [
        randomUUID(),
        circleId,
        rosa,
        randomUUID(),
        randomUUID(),
        luis,
        randomUUID(),
        await seededPrice(app, { payout: 600_000, turns: 6, position: 1 }),
        await seededPrice(app, { payout: 600_000, turns: 6, position: 2 }),
      ],
    );
    const installmentId = randomUUID();
    await database.query(
      `INSERT INTO circle_installments (id, circle_id, user_id, position, turn, period, due_on,
         amount, currency, status)
       VALUES ($1, $2, $3, 1, 1, date_trunc('month', $4::date), $4::date, 100000, 'PEN',
               'overdue')`,
      [installmentId, circleId, rosa, day(-1)],
    );
    const expulsionId = randomUUID();
    await database.query(
      `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
         overdue_amount, late_fee_amount, refund_amount, currency)
       VALUES ($1, $2, $3, 2, date_trunc('month', $4::date), $4::date, 100000, 5000, 95000, 'PEN')`,
      [expulsionId, circleId, luis, day(0)],
    );
    return { installmentId, expulsionId, circleId };
  }

  const view = (token: string, name: string) =>
    http()
      .get(`/admin/v1/delinquency?view=${name}&limit=100`)
      .set('Authorization', `Bearer ${token}`);

  it('muestra gracia, expulsiones, deudas y devoluciones con datos enmascarados', async () => {
    const { installmentId, expulsionId, circleId } = await seed();
    const finance = await staff(['finance']);

    const grace = (await view(finance, 'grace').expect(200)).body.data;
    expect(grace.items).toContainEqual(
      expect.objectContaining({
        id: installmentId,
        circleId,
        member: expect.objectContaining({ name: 'Rosa Q.' }),
        amount: { amount: 100000, currency: 'PEN' },
        graceEndsOn: day(2),
        settledAt: null,
      }),
    );
    expect(grace.pending).toEqual([expect.objectContaining({ currency: 'PEN' })]);

    const debts = (await view(finance, 'debts').expect(200)).body.data;
    expect(debts.items).toContainEqual(
      expect.objectContaining({
        id: expulsionId,
        member: expect.objectContaining({ name: 'Luis Q.' }),
        amount: { amount: 100000, currency: 'PEN' },
        lateFee: { amount: 5000, currency: 'PEN' },
        settledAt: null,
      }),
    );
    const refunds = (await view(finance, 'refunds').expect(200)).body.data;
    expect(refunds.items).toContainEqual(
      expect.objectContaining({
        id: expulsionId,
        amount: { amount: 95000, currency: 'PEN' },
        // Todavía no está retenida: la junta no ha cerrado, así que no hay nada que congelar.
        refundFrozenAt: null,
      }),
    );
    const expelled = (await view(finance, 'expelled').expect(200)).body.data;
    const expelledIds = (expelled.items as { id: string }[]).map((item) => item.id);
    expect(expelledIds).toContain(expulsionId);
    expect(JSON.stringify(expelled)).not.toContain('@mail.com');
  });

  /**
   * Una junta con un expulsado que **ya habia cobrado el pozo**: es el caso que R20 castiga con
   * todas las cuotas restantes, y el unico en el que el desglose tiene dos secciones.
   *
   * Los importes no se escriben a mano: se derivan del mismo precio congelado que se siembra, tal
   * y como los habria escrito `CircleCycle.expel()`. Si se fijaran a mano, la prueba pasaria con un
   * desglose que cuadra contra un numero inventado y no contra el que guarda la aplicacion.
   */
  async function seedPaidOutDebt(
    options: { position?: number; expelledTurn?: number; withMembership?: boolean } = {},
  ): Promise<{ expulsionId: string; installments: number[] }> {
    const { position = 1, expelledTurn = 3, withMembership = true } = options;
    const circleId = randomUUID();
    const ana = randomUUID();
    await database.query(
      `INSERT INTO users (id, email, status, first_name, last_name)
       VALUES ($1, $2, 'active', 'Ana', 'Rojas')`,
      [ana, `${ana}@mail.com`],
    );
    await database.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state)
       VALUES ($1, 600000, 'PEN', 6, '2027-01-01', 'contributing')`,
      [circleId],
    );
    const price = await seededPrice(app, { payout: 600_000, turns: 6, position });
    const { installments, retention = 0 } = JSON.parse(price) as {
      installments: number[];
      retention?: number;
    };
    if (withMembership) {
      await database.query(
        `INSERT INTO circle_memberships
           (id, circle_id, user_id, position, idempotency_key, expelled_at, price)
         VALUES ($1, $2, $3, $4, $5, now(), $6)`,
        [randomUUID(), circleId, ana, position, randomUUID(), price],
      );
    }
    // Quien ya cobro debe los turnos que le quedaban; quien no, solo la cuota impaga.
    const alreadyPaidOut = position <= expelledTurn - 1;
    const owedTurns = alreadyPaidOut
      ? installments.slice(expelledTurn - 1)
      : [installments[expelledTurn - 1]!];
    const owed = owedTurns.reduce((total, amount) => total + amount, 0);
    const applied = alreadyPaidOut ? Math.min(retention, owed) : 0;
    const lateFee = 5000;
    const expulsionId = randomUUID();
    const dueOn = `2027-0${expelledTurn}-01`;
    await database.query(
      `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
         overdue_amount, late_fee_amount, currency)
       VALUES ($1, $2, $3, $4, $5::date, ($5::date + 4), $6, $7, 'PEN')`,
      [expulsionId, circleId, ana, position, dueOn, owed - applied, lateFee],
    );
    return { expulsionId, installments };
  }

  it('desglosa la deuda en vencidas y futuras, y los subtotales suman el total (COPAYNI-142)', async () => {
    const { expulsionId, installments } = await seedPaidOutDebt();
    const finance = await staff(['finance']);

    const detail = (
      await http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${finance}`)
        .expect(200)
    ).body.data as DebtDetailBody;

    expect(detail.member.name).toBe('Ana R.');
    const breakdown = detail.breakdown!;
    // Una vencida (el turno 3, el que causo la expulsion) y tres que todavia no vencian.
    expect(breakdown.overdue.map(({ turn }) => turn)).toEqual([3]);
    expect(breakdown.upcoming.map(({ turn }) => turn)).toEqual([4, 5, 6]);
    // Identificada por su turno y su dia, no por su mes (COPAYNI-118).
    expect(breakdown.overdue[0]!.label).toBe('Mes 3 · 2027-03-01');
    expect(breakdown.overdue[0]!.dueOn).toBe('2027-03-01');
    // El capital y el cargo, por separado.
    expect(breakdown.overdue[0]!.lateFee).toEqual({ amount: 5000, currency: 'PEN' });
    expect(breakdown.upcoming.every(({ lateFee }) => lateFee === null)).toBe(true);
    expect(breakdown.lateFee).toEqual({ amount: 5000, currency: 'PEN' });
    // Los subtotales suman el total que ya mostraba la lista, sin redondeos intermedios.
    expect(breakdown.overdueSubtotal.amount).toBe(installments[2]);
    expect(breakdown.upcomingSubtotal.amount).toBe(
      installments.slice(3).reduce((total, amount) => total + amount, 0),
    );
    expect(breakdown.principal.amount + breakdown.lateFee.amount).toBe(breakdown.total.amount);
    expect(breakdown.total).toEqual(detail.total);
    expect(
      breakdown.overdueSubtotal.amount +
        breakdown.upcomingSubtotal.amount -
        breakdown.retention.amount,
    ).toBe(breakdown.principal.amount);
  });

  it('a quien fue expulsado antes de su turno no le cobra las cuotas que faltaban', async () => {
    // El mismo molde, pero con el turno 6: se la expulsa por la cuota del turno 3 sin haber
    // cobrado, asi que su deuda es esa cuota y nada mas. Es lo contrario de R20, y es lo correcto:
    // lo pagado se le devuelve al cerrar la junta.
    const { expulsionId, installments } = await seedPaidOutDebt({ position: 6, expelledTurn: 3 });
    const operations = await staff(['operations']);

    const detail = (
      await http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${operations}`)
        .expect(200)
    ).body.data as DebtDetailBody;

    expect(detail.breakdown).not.toBeNull();
    const breakdown = detail.breakdown!;
    expect(breakdown.overdue.map(({ turn }) => turn)).toEqual([3]);
    expect(breakdown.upcoming).toEqual([]);
    expect(breakdown.overdueSubtotal.amount).toBe(installments[2]);
    // Sin pozo cobrado no hay retencion que descontar.
    expect(breakdown.retention.amount).toBe(0);
    expect(breakdown.total).toEqual(detail.total);
  });

  it('sin membresia que leer entrega el total y no inventa un desglose', async () => {
    // `circle_memberships.price` es NOT NULL desde COPAYNI-131, asi que toda membresia tiene su
    // precio congelado; lo que si puede faltar es la membresia. Antes que un desglose que no suma,
    // ninguno: el total es el dato autoritativo y operaciones negocia sobre el.
    const { expulsionId } = await seedPaidOutDebt({ withMembership: false });
    const finance = await staff(['finance']);

    const detail = (
      await http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${finance}`)
        .expect(200)
    ).body.data as DebtDetailBody;

    expect(detail.breakdown).toBeNull();
    expect(detail.total.amount).toBeGreaterThan(0);
  });

  it('el desglose tambien se restringe, y una deuda que no existe es 404', async () => {
    const { expulsionId } = await seed();
    const support = await staff(['support']);
    const finance = await staff(['finance']);

    await http()
      .get(`/admin/v1/delinquency/debts/${expulsionId}`)
      .set('Authorization', `Bearer ${support}`)
      .expect(403);
    await http()
      .get(`/admin/v1/delinquency/debts/${randomUUID()}`)
      .set('Authorization', `Bearer ${finance}`)
      .expect(404);
    await http()
      .get('/admin/v1/delinquency/debts/no-es-uuid')
      .set('Authorization', `Bearer ${finance}`)
      .expect(400);
  });

  /**
   * Condonar el cargo por mora (COPAYNI-143). El cargo original no se toca: se registra la
   * excepción con su motivo y la deuda baja solo cuando otra persona la aprueba.
   */
  describe('condonación del cargo por mora', () => {
    const detailOf = (token: string, expulsionId: string) =>
      http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${token}`);
    const propose = (token: string, expulsionId: string, body: Record<string, unknown>) =>
      http()
        .post(`/admin/v1/delinquency/debts/${expulsionId}/late-fee-waivers`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reasonCode: 'gateway_failure', ...body });
    const decide = (token: string, id: string, decision: 'approve' | 'reject', reason?: string) =>
      http()
        .post(`/admin/v1/delinquency/late-fee-waivers/${id}/${decision}`)
        .set('Authorization', `Bearer ${token}`)
        .send(reason ? { reason } : {});
    const waiverRows = (expulsionId: string) =>
      database.query<{ amount: string }[]>(
        `SELECT amount::text AS amount FROM delinquency_waivers WHERE expulsion_id = $1`,
        [expulsionId],
      );

    it('una persona propone, otra aprueba y recién entonces baja la deuda', async () => {
      // Con el molde que sí cuadra, para poder comprobar que el desglose conserva el cargo entero.
      const { expulsionId } = await seedPaidOutDebt();
      const ana = await session(['finance']);
      const luis = await session(['finance']);

      const proposed = (
        await propose(ana.token, expulsionId, {
          amount: 3000,
          note: 'La pasarela devolvió timeout',
        }).expect(201)
      ).body.data;
      expect(proposed).toMatchObject({
        status: 'pending',
        waiver: {
          expulsionId,
          amount: { amount: 3000, currency: 'PEN' },
          reasonCode: 'gateway_failure',
          note: 'La pasarela devolvió timeout',
        },
        proposedBy: { email: ana.email },
        decidedBy: null,
      });
      // Pendiente no condona: la deuda sigue entera.
      expect(await waiverRows(expulsionId)).toHaveLength(0);
      const before = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(before.waived.amount).toBe(0);
      expect(before.outstanding).toEqual(before.total);

      // Quien propuso no decide, ni siquiera con otro id si el correo es el mismo.
      const self = await decide(ana.token, proposed.id, 'approve').expect(403);
      expect(self.body.error.code).toBe('APPROVAL_SELF_DECISION');

      const approved = (await decide(luis.token, proposed.id, 'approve').expect(200)).body.data;
      expect(approved).toMatchObject({ status: 'approved', decidedBy: { email: luis.email } });
      expect(await waiverRows(expulsionId)).toEqual([{ amount: '3000' }]);

      const after = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      // El cargo aplicado se sigue viendo y la condonación es un componente aparte, con su motivo
      // y su aprobador; lo que baja es lo que queda por cobrar.
      expect(after.total).toEqual(before.total);
      expect(after.breakdown!.lateFee).toEqual({ amount: 5000, currency: 'PEN' });
      expect(after.waived).toEqual({ amount: 3000, currency: 'PEN' });
      expect(after.outstanding.amount).toBe(before.total.amount - 3000);
      expect(after.waivers).toEqual([
        expect.objectContaining({
          amount: { amount: 3000, currency: 'PEN' },
          reasonCode: 'gateway_failure',
          note: 'La pasarela devolvió timeout',
          approvedBy: luis.email,
        }),
      ]);
      // Y la fila de la lista lo lleva también, sin descontarlo del cargo.
      const debts = (await view(ana.token, 'debts').expect(200)).body.data as {
        items: { id: string; lateFee: unknown; waived: unknown }[];
      };
      expect(debts.items.find((item) => item.id === expulsionId)).toMatchObject({
        lateFee: { amount: 5000, currency: 'PEN' },
        waived: { amount: 3000, currency: 'PEN' },
      });
    });

    it('reintentar la misma aprobación no crea una segunda condonación', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);
      const proposed = (await propose(ana.token, expulsionId, { amount: 5000 }).expect(201)).body
        .data;

      await decide(luis.token, proposed.id, 'approve').expect(200);
      const retry = await decide(luis.token, proposed.id, 'approve').expect(409);
      expect(retry.body.error.code).toBe('APPROVAL_NOT_PENDING');
      expect(await waiverRows(expulsionId)).toHaveLength(1);
    });

    it('no condona más que el cargo aplicado, ni suma más entre varias', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);

      const tooMuch = await propose(ana.token, expulsionId, { amount: 5001 }).expect(400);
      expect(tooMuch.body.error.details).toMatchObject({
        amount: 'exceeds_late_fee',
        available: '5000',
      });

      const first = (await propose(ana.token, expulsionId, { amount: 4000 }).expect(201)).body.data;
      // Mientras una espera decisión no se abre otra: dos pendientes sumarían más que el cargo.
      const clash = await propose(ana.token, expulsionId, { amount: 1000 }).expect(409);
      expect(clash.body.error.code).toBe('WAIVER_PROPOSAL_PENDING');

      await decide(luis.token, first.id, 'approve').expect(200);
      const overflow = await propose(ana.token, expulsionId, { amount: 1001 }).expect(400);
      expect(overflow.body.error.details).toMatchObject({ available: '1000' });
      await propose(ana.token, expulsionId, { amount: 1000 }).expect(201);
    });

    it('rechazar cierra la propuesta con su motivo y no condona nada', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);
      const proposed = (await propose(ana.token, expulsionId, { amount: 5000 }).expect(201)).body
        .data;

      const rejected = (
        await decide(luis.token, proposed.id, 'reject', 'El cobro sí se intentó').expect(200)
      ).body.data;
      expect(rejected).toMatchObject({
        status: 'rejected',
        decisionReason: 'El cobro sí se intentó',
      });
      expect(await waiverRows(expulsionId)).toHaveLength(0);
      const listed = (
        await http()
          .get('/admin/v1/delinquency/late-fee-waivers?status=rejected&limit=100')
          .set('Authorization', `Bearer ${ana.token}`)
          .expect(200)
      ).body.data as { items: { id: string; waiver: { expulsionId: string } }[] };
      expect(listed.items.map(({ id }) => id)).toContain(proposed.id);
    });

    it('operaciones ve la mora pero no condona, y soporte no ve nada', async () => {
      const { expulsionId } = await seed();
      const operations = await staff(['operations']);
      const support = await staff(['support']);

      await propose(operations, expulsionId, { amount: 1000 }).expect(403);
      await http()
        .get('/admin/v1/delinquency/late-fee-waivers')
        .set('Authorization', `Bearer ${operations}`)
        .expect(200);
      await http()
        .get('/admin/v1/delinquency/late-fee-waivers')
        .set('Authorization', `Bearer ${support}`)
        .expect(403);
      // Un motivo fuera del catálogo tampoco entra.
      const finance = await staff(['finance']);
      await propose(finance, expulsionId, { amount: 1000, reasonCode: 'porque-si' }).expect(400);
    });
  });

  /**
   * Quita de la deuda (COPAYNI-144). La deuda original no se toca: se registra la excepción con su
   * motivo, el saldo baja al aprobarla y, si llega a cero, la deuda queda cerrada por quita.
   */
  describe('quita de la deuda', () => {
    const detailOf = (token: string, expulsionId: string) =>
      http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${token}`);
    const propose = (token: string, expulsionId: string, body: Record<string, unknown>) =>
      http()
        .post(`/admin/v1/delinquency/debts/${expulsionId}/write-offs`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reasonCode: 'unlocatable', ...body });
    const decide = (token: string, id: string, decision: 'approve' | 'reject', reason?: string) =>
      http()
        .post(`/admin/v1/delinquency/write-offs/${id}/${decision}`)
        .set('Authorization', `Bearer ${token}`)
        .send(reason ? { reason } : {});
    const writeOffRows = (expulsionId: string) =>
      database.query<{ amount: string }[]>(
        'SELECT amount::text AS amount FROM debt_writeoffs WHERE expulsion_id = $1',
        [expulsionId],
      );
    const closedAt = async (expulsionId: string): Promise<Date | null> => {
      const [row] = await database.query<{ written_off_at: Date | null }[]>(
        'SELECT written_off_at FROM circle_expulsions WHERE id = $1',
        [expulsionId],
      );
      return row?.written_off_at ?? null;
    };

    /**
     * Un expulsado antes de su turno cuya junta congeló una penalidad **por debajo del piso**: el
     * 2 %, así que recupera 392 000 de los 400 000 que pagó, más de lo que el 5 % del PO permite.
     * Es el único escenario en que el piso llega a morder.
     */
    async function seedRefundBelowFloor(): Promise<string> {
      const circleId = randomUUID();
      const userId = randomUUID();
      await database.query(
        `INSERT INTO users (id, email, status, first_name, last_name)
         VALUES ($1, $2, 'active', 'Marta', 'Soto')`,
        [userId, `${userId}@mail.com`],
      );
      await database.query(
        `INSERT INTO circles (id, payout_amount, currency, turns, starts_on, cycle_state)
         VALUES ($1, 600000, 'PEN', 6, '2026-11-01', 'contributing')`,
        [circleId],
      );
      const expulsionId = randomUUID();
      await database.query(
        `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
           overdue_amount, late_fee_amount, paid_amount, refund_amount, currency)
         VALUES ($1, $2, $3, 5, date_trunc('month', $4::date), $4::date, 300000, 0, 400000,
                 392000, 'PEN')`,
        [expulsionId, circleId, userId, day(0)],
      );
      return expulsionId;
    }

    it('una persona propone, otra aprueba y recién entonces baja el saldo', async () => {
      const { expulsionId } = await seedPaidOutDebt();
      const ana = await session(['finance']);
      const luis = await session(['finance']);

      const before = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      const proposed = (
        await propose(ana.token, expulsionId, {
          amount: 150_000,
          note: 'Tres intentos de contacto sin respuesta',
        }).expect(201)
      ).body.data;
      expect(proposed).toMatchObject({
        status: 'pending',
        writeOff: {
          expulsionId,
          amount: { amount: 150_000, currency: 'PEN' },
          reasonCode: 'unlocatable',
          note: 'Tres intentos de contacto sin respuesta',
        },
        proposedBy: { email: ana.email },
        decidedBy: null,
      });
      // Pendiente no quita: el saldo sigue entero.
      expect(await writeOffRows(expulsionId)).toHaveLength(0);
      const pending = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(pending.writtenOff.amount).toBe(0);
      expect(pending.outstanding).toEqual(before.total);

      // Quien propuso no decide, ni siquiera con otro id si el correo es el mismo.
      const self = await decide(ana.token, proposed.id, 'approve').expect(403);
      expect(self.body.error.code).toBe('APPROVAL_SELF_DECISION');

      const approved = (await decide(luis.token, proposed.id, 'approve').expect(200)).body.data;
      expect(approved).toMatchObject({ status: 'approved', decidedBy: { email: luis.email } });
      expect(await writeOffRows(expulsionId)).toEqual([{ amount: '150000' }]);

      const after = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      // La deuda original se sigue viendo entera; la quita es un componente aparte, con su motivo
      // y su aprobador, y lo que baja es lo que queda por cobrar.
      expect(after.total).toEqual(before.total);
      expect(after.writtenOff).toEqual({ amount: 150_000, currency: 'PEN' });
      expect(after.outstanding.amount).toBe(before.total.amount - 150_000);
      expect(after.closedByWriteOff).toBe(false);
      expect(after.writeOffs).toEqual([
        expect.objectContaining({
          amount: { amount: 150_000, currency: 'PEN' },
          reasonCode: 'unlocatable',
          note: 'Tres intentos de contacto sin respuesta',
          approvedBy: luis.email,
        }),
      ]);
      // Y la fila de la lista lo lleva también, con su propio total en la vista.
      const debts = (await view(ana.token, 'debts').expect(200)).body.data as {
        items: { id: string; writtenOff: unknown; writtenOffAt: string | null }[];
        writtenOff: { amount: number; currency: string }[];
      };
      expect(debts.items.find((item) => item.id === expulsionId)).toMatchObject({
        writtenOff: { amount: 150_000, currency: 'PEN' },
        writtenOffAt: null,
      });
      expect(debts.writtenOff).toContainEqual(
        expect.objectContaining({ currency: 'PEN', amount: expect.any(Number) }),
      );
    });

    it('la quita que cubre el saldo cierra la deuda y deja de contar como pendiente', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);
      // 100 000 de capital más 5 000 de cargo.
      const proposed = (await propose(ana.token, expulsionId, { amount: 105_000 }).expect(201)).body
        .data;
      await decide(luis.token, proposed.id, 'approve').expect(200);

      await expect(closedAt(expulsionId)).resolves.not.toBeNull();
      const detail = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(detail.closedByWriteOff).toBe(true);
      expect(detail.outstanding.amount).toBe(0);
      // Cerrada por quita no es saldada: `settledAt` sigue vacío y el estado se lee aparte.
      expect(detail.settledAt).toBeNull();
      const debts = (await view(ana.token, 'debts').expect(200)).body.data as {
        items: { id: string; writtenOffAt: string | null }[];
      };
      expect(debts.items.find((item) => item.id === expulsionId)?.writtenOffAt).not.toBeNull();

      // Y sobre una deuda ya cerrada no se propone otra quita.
      const again = await propose(ana.token, expulsionId, { amount: 1 }).expect(409);
      expect(again.body.error.code).toBe('DEBT_ALREADY_WRITTEN_OFF');
    });

    it('no quita más que el saldo, ni suma más entre varias', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);

      const tooMuch = await propose(ana.token, expulsionId, { amount: 105_001 }).expect(400);
      expect(tooMuch.body.error.details).toMatchObject({
        amount: 'exceeds_outstanding',
        available: '105000',
      });

      const first = (await propose(ana.token, expulsionId, { amount: 100_000 }).expect(201)).body
        .data;
      // Mientras una espera decisión no se abre otra: dos pendientes sumarían más que el saldo.
      const clash = await propose(ana.token, expulsionId, { amount: 1000 }).expect(409);
      expect(clash.body.error.code).toBe('WRITEOFF_PROPOSAL_PENDING');

      await decide(luis.token, first.id, 'approve').expect(200);
      const overflow = await propose(ana.token, expulsionId, { amount: 5001 }).expect(400);
      expect(overflow.body.error.details).toMatchObject({ available: '5000' });
    });

    it('rechaza la quita que violaría el piso del 5 % de penalidad', async () => {
      const expulsionId = await seedRefundBelowFloor();
      const ana = await session(['finance']);

      const detail = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(detail.paid).toMatchObject({ amount: 400_000 });
      expect(detail.refund).toMatchObject({ amount: 392_000 });

      // El saldo es 300 000 y aun así no se puede quitar entero: su devolución ya recupera 12 000
      // más de lo que el piso permite, y la quita no puede además perdonar ese exceso.
      const breached = await propose(ana.token, expulsionId, {
        amount: 300_000,
        reasonCode: 'settlement_agreement',
      }).expect(400);
      expect(breached.body.error.details).toMatchObject({
        amount: 'breaches_penalty_floor',
        available: '288000',
      });
      expect(breached.body.error.message).toContain('penalidad mínima del 5 %');
      await propose(ana.token, expulsionId, {
        amount: 288_000,
        reasonCode: 'settlement_agreement',
      }).expect(201);
    });

    it('reintentar la misma aprobación no crea una segunda quita', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);
      const proposed = (await propose(ana.token, expulsionId, { amount: 50_000 }).expect(201)).body
        .data;

      await decide(luis.token, proposed.id, 'approve').expect(200);
      const retry = await decide(luis.token, proposed.id, 'approve').expect(409);
      expect(retry.body.error.code).toBe('APPROVAL_NOT_PENDING');
      expect(await writeOffRows(expulsionId)).toHaveLength(1);
    });

    it('rechazar cierra la propuesta con su motivo y no quita nada', async () => {
      const { expulsionId } = await seed();
      const ana = await session(['finance']);
      const luis = await session(['finance']);
      const proposed = (await propose(ana.token, expulsionId, { amount: 50_000 }).expect(201)).body
        .data;

      const rejected = (
        await decide(luis.token, proposed.id, 'reject', 'Hay un teléfono nuevo').expect(200)
      ).body.data;
      expect(rejected).toMatchObject({
        status: 'rejected',
        decisionReason: 'Hay un teléfono nuevo',
      });
      expect(await writeOffRows(expulsionId)).toHaveLength(0);
      const listed = (
        await http()
          .get('/admin/v1/delinquency/write-offs?status=rejected&limit=100')
          .set('Authorization', `Bearer ${ana.token}`)
          .expect(200)
      ).body.data as { items: { id: string }[] };
      expect(listed.items.map(({ id }) => id)).toContain(proposed.id);
    });

    it('operaciones ve las quitas pero no las propone, y soporte no ve nada', async () => {
      const { expulsionId } = await seed();
      const operations = await staff(['operations']);
      const support = await staff(['support']);

      await propose(operations, expulsionId, { amount: 1000 }).expect(403);
      await http()
        .get('/admin/v1/delinquency/write-offs')
        .set('Authorization', `Bearer ${operations}`)
        .expect(200);
      await http()
        .get('/admin/v1/delinquency/write-offs')
        .set('Authorization', `Bearer ${support}`)
        .expect(403);
      // Un motivo del otro catálogo tampoco entra: condonar un cargo no es quitar deuda.
      const finance = await staff(['finance']);
      await propose(finance, expulsionId, { amount: 1000, reasonCode: 'goodwill' }).expect(400);
    });
  });

  /**
   * Liberación manual de una devolución retenida (COPAYNI-145). Es la excepción al riel de la
   * opción X: la deuda sigue viva y aun así finanzas decide pagar, con motivo y doble aprobación.
   */
  describe('liberación de la devolución retenida', () => {
    /** La junta de `seed()`, pero cerrada y con la devolución de Luis retenida por su deuda. */
    async function seedFrozenRefund(): Promise<{ expulsionId: string; circleId: string }> {
      const { expulsionId, circleId } = await seed();
      await database.query("UPDATE circles SET cycle_state = 'finished' WHERE id = $1", [circleId]);
      await database.query('UPDATE circle_expulsions SET refund_frozen_at = now() WHERE id = $1', [
        expulsionId,
      ]);
      return { expulsionId, circleId };
    }

    const detailOf = (token: string, expulsionId: string) =>
      http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${token}`);
    const propose = (token: string, expulsionId: string, body: Record<string, unknown> = {}) =>
      http()
        .post(`/admin/v1/delinquency/debts/${expulsionId}/refund-release`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reasonCode: 'debt_written_off', ...body });
    const decide = (token: string, id: string, decision: 'approve' | 'reject', reason?: string) =>
      http()
        .post(`/admin/v1/delinquency/refund-releases/${id}/${decision}`)
        .set('Authorization', `Bearer ${token}`)
        .send(reason ? { reason } : {});
    const releaseRows = (expulsionId: string) =>
      database.query<{ amount: string }[]>(
        'SELECT amount::text AS amount FROM refund_releases WHERE expulsion_id = $1',
        [expulsionId],
      );
    const paidEntries = (circleId: string) =>
      database.query<{ account: string; amount: string }[]>(
        `SELECT e.account, e.amount::text AS amount
           FROM ledger_entries e
           JOIN ledger_transactions t ON t.key = e.transaction_key
          WHERE t.kind = 'refund_paid' AND t.circle_id = $1
          ORDER BY e.account`,
        [circleId],
      );

    it('una persona propone, otra aprueba y recién entonces sale el dinero', async () => {
      const { expulsionId, circleId } = await seedFrozenRefund();
      const ana = await session(['finance']);
      const luis = await session(['finance']);

      const proposed = (
        await propose(ana.token, expulsionId, {
          note: 'La deuda se cerró por quita el 12/06',
        }).expect(201)
      ).body.data;
      // El importe no se pide: es la devolución retenida, entera.
      expect(proposed).toMatchObject({
        status: 'pending',
        release: {
          expulsionId,
          amount: { amount: 95_000, currency: 'PEN' },
          reasonCode: 'debt_written_off',
          note: 'La deuda se cerró por quita el 12/06',
        },
        proposedBy: { email: ana.email },
        decidedBy: null,
      });
      // Pendiente no paga: la devolución sigue retenida y el ledger, quieto.
      expect(await releaseRows(expulsionId)).toHaveLength(0);
      expect(await paidEntries(circleId)).toEqual([]);
      const pending = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(pending.frozenRefund).toEqual({ amount: 95_000, currency: 'PEN' });

      // Quien propuso no decide, ni con otro id si el correo es el mismo.
      const self = await decide(ana.token, proposed.id, 'approve').expect(403);
      expect(self.body.error.code).toBe('APPROVAL_SELF_DECISION');

      const approved = (await decide(luis.token, proposed.id, 'approve').expect(200)).body.data;
      expect(approved).toMatchObject({ status: 'approved', decidedBy: { email: luis.email } });
      expect(await releaseRows(expulsionId)).toEqual([{ amount: '95000' }]);
      expect(await paidEntries(circleId)).toEqual([
        { account: 'external', amount: '95000' },
        { account: 'refunds_payable', amount: '-95000' },
      ]);

      // Ya no está retenida, y la liberación queda a la vista con su motivo y su aprobador.
      const after = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(after.frozenRefund).toBeNull();
      expect(after.refundReleases).toEqual([
        expect.objectContaining({
          amount: { amount: 95_000, currency: 'PEN' },
          reasonCode: 'debt_written_off',
          note: 'La deuda se cerró por quita el 12/06',
          approvedBy: luis.email,
        }),
      ]);
      // Y la deuda sigue viva: liberar la devolución no la cobra ni la cierra.
      expect(after.outstanding).toEqual(after.total);
      expect(after.settledAt).toBeNull();
    });

    it('reintentar la misma aprobación no paga dos veces', async () => {
      const { expulsionId, circleId } = await seedFrozenRefund();
      const ana = await session(['finance']);
      const luis = await staff(['finance']);
      const proposed = (await propose(ana.token, expulsionId).expect(201)).body.data;
      await decide(luis, proposed.id, 'approve').expect(200);

      // La propuesta ya está decidida: el riel la rechaza antes de tocar el dinero.
      const retry = await decide(luis, proposed.id, 'approve').expect(409);
      expect(retry.body.error.code).toBe('APPROVAL_NOT_PENDING');
      expect(await releaseRows(expulsionId)).toHaveLength(1);
      expect(await paidEntries(circleId)).toHaveLength(2);
    });

    it('rechazarla deja la devolución retenida, con el motivo registrado', async () => {
      const { expulsionId, circleId } = await seedFrozenRefund();
      const ana = await session(['finance']);
      const luis = await staff(['finance']);
      const proposed = (await propose(ana.token, expulsionId).expect(201)).body.data;

      const rejected = (
        await decide(luis, proposed.id, 'reject', 'Hay un acuerdo de pago en curso').expect(200)
      ).body.data;

      expect(rejected).toMatchObject({
        status: 'rejected',
        decisionReason: 'Hay un acuerdo de pago en curso',
      });
      expect(await releaseRows(expulsionId)).toHaveLength(0);
      expect(await paidEntries(circleId)).toEqual([]);
      const detail = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(detail.frozenRefund).toEqual({ amount: 95_000, currency: 'PEN' });
      expect(detail.refundReleases).toEqual([]);
    });

    it('cada negativa dice por qué, y no solo que no se puede', async () => {
      const finance = await staff(['finance']);
      // La junta sigue aportando: la devolución ni siquiera está calculada todavía.
      const { expulsionId: contributing } = await seed();
      const open = await propose(finance, contributing).expect(409);
      expect(open.body.error.code).toBe('CIRCLE_NOT_FINISHED');

      // Cerrada, pero la devolución se pagó al cerrar porque no había deuda: no hay nada retenido.
      const { expulsionId: notFrozen, circleId } = await seed();
      await database.query("UPDATE circles SET cycle_state = 'finished' WHERE id = $1", [circleId]);
      const loose = await propose(finance, notFrozen).expect(409);
      expect(loose.body.error.code).toBe('REFUND_NOT_FROZEN');

      // Retenida y luego pagada: ya se liberó, por el cobro de la deuda o por otra excepción.
      const { expulsionId: paid } = await seedFrozenRefund();
      await database.query('UPDATE circle_expulsions SET refunded_at = now() WHERE id = $1', [
        paid,
      ]);
      const already = await propose(finance, paid).expect(409);
      expect(already.body.error.code).toBe('REFUND_ALREADY_PAID');

      // Y quien ya había cobrado su pozo no tiene devolución que liberar.
      const { expulsionId: noRefund, circleId: closed } = await seed();
      await database.query("UPDATE circles SET cycle_state = 'finished' WHERE id = $1", [closed]);
      await database.query('UPDATE circle_expulsions SET refund_amount = NULL WHERE id = $1', [
        noRefund,
      ]);
      const nothing = await propose(finance, noRefund).expect(409);
      expect(nothing.body.error.code).toBe('NO_REFUND_TO_RELEASE');
    });

    it('no admite dos propuestas a la vez sobre la misma devolución', async () => {
      const { expulsionId } = await seedFrozenRefund();
      const ana = await staff(['finance']);
      const luis = await staff(['finance']);
      await propose(ana, expulsionId).expect(201);

      const second = await propose(luis, expulsionId).expect(409);
      expect(second.body.error.code).toBe('RELEASE_PROPOSAL_PENDING');
    });

    it('operaciones ve las liberaciones pero no las propone, y soporte no ve nada', async () => {
      const { expulsionId } = await seedFrozenRefund();
      const operations = await staff(['operations']);
      const support = await staff(['support']);

      await propose(operations, expulsionId).expect(403);
      await http()
        .get('/admin/v1/delinquency/refund-releases')
        .set('Authorization', `Bearer ${operations}`)
        .expect(200);
      await http()
        .get('/admin/v1/delinquency/refund-releases')
        .set('Authorization', `Bearer ${support}`)
        .expect(403);
      // Un motivo del catálogo de las quitas no entra: liberar no es quitar.
      const finance = await staff(['finance']);
      await propose(finance, expulsionId, { reasonCode: 'cost_exceeds_debt' }).expect(400);
      // Y la propuesta aparece en la lista del riel.
      const ana = await staff(['finance']);
      const proposed = (await propose(ana, expulsionId).expect(201)).body.data;
      const listed = (
        await http()
          .get('/admin/v1/delinquency/refund-releases?status=pending&limit=50')
          .set('Authorization', `Bearer ${ana}`)
          .expect(200)
      ).body.data as { items: { id: string }[] };
      expect(listed.items.map(({ id }) => id)).toContain(proposed.id);
    });
  });

  it('una devolución retenida por deuda viva se ve retenida en la vista y en el detalle', async () => {
    // Opción X (pending-scope §3.1). Lo que la API tiene que distinguir son dos filas que de otro
    // modo se leen igual: la retenida y la que solo espera a que la junta cierre. Las dos llegan
    // sin `settledAt`.
    const { expulsionId } = await seed();
    await database.query('UPDATE circle_expulsions SET refund_frozen_at = now() WHERE id = $1', [
      expulsionId,
    ]);
    const finance = await staff(['finance']);

    const refunds = (await view(finance, 'refunds').expect(200)).body.data;
    expect(refunds.items).toContainEqual(
      expect.objectContaining({
        id: expulsionId,
        refundFrozenAt: expect.any(String),
        settledAt: null,
      }),
    );
    const debtDetail = async () =>
      (
        await http()
          .get(`/admin/v1/delinquency/debts/${expulsionId}`)
          .set('Authorization', `Bearer ${finance}`)
          .expect(200)
      ).body.data as DebtDetailBody;
    expect((await debtDetail()).frozenRefund).toEqual({ amount: 95000, currency: 'PEN' });

    // Y cuando se paga deja de estar retenida, sin perder la prueba de que llegó a estarlo.
    await database.query('UPDATE circle_expulsions SET refunded_at = now() WHERE id = $1', [
      expulsionId,
    ]);
    expect((await debtDetail()).frozenRefund).toBeNull();
  });

  it('pagina y restringe a finanzas, operaciones y el admin general', async () => {
    await seed();
    await seed();
    const operations = await staff(['operations']);
    const first = (
      await http()
        .get('/admin/v1/delinquency?view=expelled&limit=1')
        .set('Authorization', `Bearer ${operations}`)
        .expect(200)
    ).body.data;
    expect(first.items).toHaveLength(1);
    const second = (
      await http()
        .get(`/admin/v1/delinquency?view=expelled&limit=1&cursor=${first.nextCursor as string}`)
        .set('Authorization', `Bearer ${operations}`)
        .expect(200)
    ).body.data;
    expect(second.items[0].id).not.toBe(first.items[0].id);

    const support = await staff(['support']);
    await view(support, 'grace').expect(403);
    await view(operations, 'nada').expect(400);
  });
  /**
   * Revertir la expulsión (COPAYNI-146). Deshace lo que la expulsión hizo: el miembro vuelve con su
   * turno, la cuota vuelve a ser cobrable y su deuda deja de existir. Lo decide otra persona.
   */
  describe('reversión de la expulsión', () => {
    /** La junta de `seed()`, con la cuota que causó la expulsión de Luis en `defaulted`. */
    async function seedReversible(): Promise<{
      expulsionId: string;
      circleId: string;
      userId: string;
      installmentId: string;
    }> {
      const { expulsionId, circleId } = await seed();
      const [owner] = await database.query<{ user_id: string }[]>(
        'SELECT user_id FROM circle_expulsions WHERE id = $1',
        [expulsionId],
      );
      const userId = owner!.user_id;
      const installmentId = randomUUID();
      await database.query(
        `INSERT INTO circle_installments (id, circle_id, user_id, position, turn, period, due_on,
           amount, currency, status)
         VALUES ($1, $2, $3, 2, 2, date_trunc('month', $4::date), $4::date, 100000, 'PEN',
                 'defaulted')`,
        [installmentId, circleId, userId, day(-1)],
      );
      return { expulsionId, circleId, userId, installmentId };
    }

    const detailOf = (token: string, expulsionId: string) =>
      http()
        .get(`/admin/v1/delinquency/debts/${expulsionId}`)
        .set('Authorization', `Bearer ${token}`);
    const propose = (token: string, expulsionId: string, body: Record<string, unknown> = {}) =>
      http()
        .post(`/admin/v1/delinquency/expulsions/${expulsionId}/reversal`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reasonCode: 'gateway_outage', ...body });
    const decide = (token: string, id: string, decision: 'approve' | 'reject', reason?: string) =>
      http()
        .post(`/admin/v1/delinquency/expulsion-reversals/${id}/${decision}`)
        .set('Authorization', `Bearer ${token}`)
        .send(reason ? { reason } : {});
    const membership = (circleId: string, userId: string) =>
      database.query<{ expelled_at: Date | null }[]>(
        'SELECT expelled_at FROM circle_memberships WHERE circle_id = $1 AND user_id = $2',
        [circleId, userId],
      );
    const installmentStatus = async (installmentId: string): Promise<string> => {
      const [row] = await database.query<{ status: string }[]>(
        'SELECT status FROM circle_installments WHERE id = $1',
        [installmentId],
      );
      return row!.status;
    };

    it('una persona propone, otra aprueba y la expulsión se deshace entera', async () => {
      const { expulsionId, circleId, userId, installmentId } = await seedReversible();
      const ana = await session(['operations']);
      const luis = await session(['operations']);

      // El detalle dice que se puede revertir antes de que nadie lo proponga.
      const before = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(before.reversible).toEqual({ can: true, blockedBy: null });
      expect(before.revertedAt).toBeNull();

      const proposed = (
        await propose(ana.token, expulsionId, {
          note: 'Caída de la pasarela del 12 al 14: ticket INC-4821',
        }).expect(201)
      ).body.data;
      expect(proposed).toMatchObject({
        status: 'pending',
        reversal: {
          expulsionId,
          installmentId,
          reasonCode: 'gateway_outage',
          note: 'Caída de la pasarela del 12 al 14: ticket INC-4821',
        },
        proposedBy: { email: ana.email },
        decidedBy: null,
      });
      // Pendiente no deshace nada: el miembro sigue fuera y la cuota sigue incobrable.
      expect((await membership(circleId, userId))[0]!.expelled_at).not.toBeNull();
      expect(await installmentStatus(installmentId)).toBe('defaulted');

      // Quien propuso no decide.
      const self = await decide(ana.token, proposed.id, 'approve').expect(403);
      expect(self.body.error.code).toBe('APPROVAL_SELF_DECISION');

      const approved = (await decide(luis.token, proposed.id, 'approve').expect(200)).body.data;
      expect(approved).toMatchObject({ status: 'approved', decidedBy: { email: luis.email } });
      // Los tres efectos, juntos: vuelve con su turno, la cuota vuelve a cobrable y la expulsión
      // queda marcada.
      expect((await membership(circleId, userId))[0]!.expelled_at).toBeNull();
      expect(await installmentStatus(installmentId)).toBe('overdue');

      const after = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(after.revertedAt).not.toBeNull();
      expect(after.reversible).toEqual({ can: false, blockedBy: 'already_reverted' });
      expect(after.expulsionReversals).toEqual([
        expect.objectContaining({
          installmentId,
          reasonCode: 'gateway_outage',
          note: 'Caída de la pasarela del 12 al 14: ticket INC-4821',
          // Luis no había cobrado su pozo, así que no hay retención que devolver.
          retentionReturned: null,
          approvedBy: luis.email,
        }),
      ]);
      // Y la deuda deja de contar: la fila sigue a la vista, marcada, pero sin nada que cobrar.
      const debts = (await view(ana.token, 'debts').expect(200)).body.data;
      expect(debts.items).toContainEqual(
        expect.objectContaining({ id: expulsionId, revertedAt: expect.any(String) }),
      );
      const own = (debts.items as { id: string; revertedAt: string | null }[]).filter(
        (item) => item.revertedAt !== null,
      );
      expect(own.map((item) => item.id)).toContain(expulsionId);
    });

    it('reintentar la aprobación no la deshace dos veces', async () => {
      const { expulsionId } = await seedReversible();
      const ana = await session(['operations']);
      const luis = await staff(['finance']);
      const proposed = (await propose(ana.token, expulsionId).expect(201)).body.data;
      await decide(luis, proposed.id, 'approve').expect(200);

      const retry = await decide(luis, proposed.id, 'approve').expect(409);
      expect(retry.body.error.code).toBe('APPROVAL_NOT_PENDING');
      const [applied] = await database.query<{ count: string }[]>(
        'SELECT count(*)::text AS count FROM circle_expulsion_reversals WHERE expulsion_id = $1',
        [expulsionId],
      );
      expect(applied!.count).toBe('1');
    });

    it('rechazarla deja al miembro fuera, con el motivo registrado', async () => {
      const { expulsionId, circleId, userId } = await seedReversible();
      const ana = await session(['operations']);
      const luis = await staff(['operations']);
      const proposed = (await propose(ana.token, expulsionId).expect(201)).body.data;

      const rejected = (
        await decide(luis, proposed.id, 'reject', 'El cobro sí se intentó tres veces').expect(200)
      ).body.data;

      expect(rejected).toMatchObject({
        status: 'rejected',
        decisionReason: 'El cobro sí se intentó tres veces',
      });
      expect((await membership(circleId, userId))[0]!.expelled_at).not.toBeNull();
      const detail = (await detailOf(ana.token, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(detail.expulsionReversals).toEqual([]);
      // Rechazada no es un no definitivo: la expulsión sigue siendo reversible.
      expect(detail.reversible.can).toBe(true);
    });

    it('si otro miembro ya tomó el turno, no deja ni proponerlo', async () => {
      const { expulsionId, circleId } = await seedReversible();
      const operations = await staff(['operations']);
      const nueva = randomUUID();
      await database.query(
        `INSERT INTO users (id, email, status, first_name, last_name)
         VALUES ($1, $2, 'active', 'Mara', 'Lopez')`,
        [nueva, `${nueva}@mail.com`],
      );
      await database.query(
        `INSERT INTO circle_memberships (id, circle_id, user_id, position, idempotency_key, price)
         VALUES ($1, $2, $3, 2, $4, $5)`,
        [
          randomUUID(),
          circleId,
          nueva,
          randomUUID(),
          await seededPrice(app, { payout: 600_000, turns: 6, position: 2 }),
        ],
      );

      const blocked = await propose(operations, expulsionId).expect(409);
      expect(blocked.body.error.code).toBe('TURN_ALREADY_TAKEN');
      const detail = (await detailOf(operations, expulsionId).expect(200)).body
        .data as DebtDetailBody;
      expect(detail.reversible).toEqual({ can: false, blockedBy: 'turn_taken' });
    });

    it('una junta ya cerrada no se revierte, y una deuda ya cobrada tampoco', async () => {
      const cerrada = await seedReversible();
      await database.query("UPDATE circles SET cycle_state = 'finished' WHERE id = $1", [
        cerrada.circleId,
      ]);
      const cobrada = await seedReversible();
      await database.query('UPDATE circle_expulsions SET settled_at = now() WHERE id = $1', [
        cobrada.expulsionId,
      ]);
      const operations = await staff(['operations']);

      const finished = await propose(operations, cerrada.expulsionId).expect(409);
      expect(finished.body.error.code).toBe('CIRCLE_ALREADY_FINISHED');
      const settled = await propose(operations, cobrada.expulsionId).expect(409);
      expect(settled.body.error.code).toBe('DEBT_ALREADY_CLOSED');
      await propose(operations, randomUUID()).expect(404);
    });

    it('solo admite una propuesta pendiente, y soporte no revierte nada', async () => {
      const { expulsionId } = await seedReversible();
      const ana = await session(['operations']);
      const support = await staff(['support']);

      const first = (await propose(ana.token, expulsionId).expect(201)).body.data;
      const second = await propose(ana.token, expulsionId).expect(409);
      expect(second.body.error.code).toBe('REVERSAL_PROPOSAL_PENDING');

      await propose(support, expulsionId).expect(403);
      await decide(support, first.id, 'approve').expect(403);
      // Y la bandeja las trae con su estado, para que la revise quien decide.
      const pending = (
        await http()
          .get('/admin/v1/delinquency/expulsion-reversals?status=pending&limit=100')
          .set('Authorization', `Bearer ${ana.token}`)
          .expect(200)
      ).body.data;
      expect((pending.items as { id: string }[]).map((item) => item.id)).toContain(first.id);
    });
  });
});
