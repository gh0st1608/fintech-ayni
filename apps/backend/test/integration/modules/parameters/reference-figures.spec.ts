import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { priceOf } from '@src/modules/circles/domain/services/slot-pricing';
import { Cadence, type CadenceId } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { toStoredPrice } from '@src/modules/circles/infrastructure/persistence/typeorm/slot-price.mapper';
import {
  BusinessParametersService,
  type ParameterEnvironment,
} from '@src/modules/parameters/application/business-parameters.service';
import { SqlParameterVersionsRepository } from '@src/modules/parameters/infrastructure/sql-parameter-versions.repository';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';
import { TestClock } from '@test/support/create-test-app';
import { TEST_DELINQUENCY, TEST_PRICING } from '@test/support/join-circle.fixture';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

/**
 * Juego de datos de referencia de los parámetros versionados (COPAYNI-138).
 *
 * El riesgo de esta épica no es que una fórmula cambie —ninguna se tocó— sino que **cambie de
 * dónde sale el número**. Esta prueba captura la huella de todo lo que ya existe y comprueba que
 * publicar una versión en **cada** grupo de retroactividad no la mueve.
 *
 * Se escribe **antes** de migrar los 37 puntos de lectura (COPAYNI-133, paso 3), que es lo que su
 * propio ticket pide y el motivo de que exista: hoy nadie lee por el puerto, así que dos de las
 * tres comprobaciones no pueden fallar todavía. Eso no las hace inútiles — las hace **la reja**:
 * el día que el refactor conecte el puerto, estas aserciones son lo que impide que un valor
 * publicado se cuele en algo que ya estaba congelado.
 *
 * Qué garantiza cada grupo, y **por qué** lo garantiza, que es lo que hay que no romper:
 *
 * - **Congelado:** el precio viaja a `circle_memberships.price` al aceptar (COPAYNI-55) y la
 *   columna es obligatoria (COPAYNI-131). Nadie lo recalcula.
 * - **Se relee en ejecución:** la política de mora vive en la junta desde que empieza a aportar
 *   (COPAYNI-130). El motor la lee de ahí, no de la configuración.
 * - **Puerta de entrada:** nada en curso lo consulta. Lo que cambia es lo que se ofrece, y eso
 *   sí tiene que cambiar: es la única de las tres donde publicar **debe** notarse.
 */
const pen = (amount: number) => Money.of(amount, 'PEN');
const at = (date: string) => new Date(`${date}T17:00:00Z`);

/** Los cuatro estados que pide el alcance, con el arranque que cada uno necesita. */
const STATES = ['collecting', 'approving', 'contributing', 'finished'] as const;
type State = (typeof STATES)[number];

interface Figures {
  circleId: string;
  cadence: string;
  state: string;
  /** Las seis del precio congelado, en unidades menores. */
  baseInstallment: number;
  fee: number;
  discount: number;
  adminFee: number;
  retention: number;
  netPayout: number;
  /** Las tres de la morosidad; `null` si esa junta no tiene expulsión. */
  lateFee: number | null;
  debt: number | null;
  refund: number | null;
  /** La política congelada de la junta, cuando ya aporta. */
  graceDays: number | null;
  lateFeeBps: number | null;
  refundPenaltyBps: number | null;
}

describe('El juego de datos de referencia no se mueve al publicar (COPAYNI-138)', () => {
  let dataSource: DataSource;
  let versions: SqlParameterVersionsRepository;

  /**
   * **Las claves de este archivo, y de ningún otro.** La tabla de versiones es de solo inserción
   * a propósito, así que no se puede limpiar entre pruebas ni entre archivos: dos suites que
   * compartan una clave se estorban según el orden en que el runner las reparta.
   * `business-parameters.spec.ts` usa las de precio y de mora; estas tres no las toca nadie más.
   */
  const KEYS = {
    frozen: 'PAYOUT_RETENTION_MAX_POT_BPS',
    runtime: 'DELINQUENCY_GRACE_DAYS_BY_CADENCE',
    gate: 'SAVING_PROGRAM_MAX',
  };

  const ENVIRONMENT: ParameterEnvironment = {
    canonical: (key) =>
      ({
        [KEYS.frozen]: '3000',
        [KEYS.runtime]: 'biweekly:2,weekly:1',
        [KEYS.gate]: '100000000',
      })[key],
    timeZone: 'America/Lima',
  };

  /** Las juntas de este archivo, para que la huella no vea las de otros. */
  const circleIds: string[] = [];
  let savingUser = '';
  let referralInvitee = '';

  beforeAll(async () => {
    dataSource = await openTestDatabase([]);
    versions = new SqlParameterVersionsRepository(dataSource);
    await seedReference();
  }, 180_000);

  afterAll(() => dataSource.destroy());

  /**
   * Una junta por cadencia y estado, con el precio congelado de cada miembro, y en la que aporta
   * una expulsión que deja mora, deuda y devolución medibles.
   */
  async function seedReference(): Promise<void> {
    for (const cadenceId of ['monthly', 'biweekly', 'weekly'] as CadenceId[]) {
      for (const state of STATES) {
        circleIds.push(await seedCircle(cadenceId, state));
      }
    }
    // Ahorro y referidos: sus importes también se congelan al aceptar (grupo A).
    savingUser = await insertTestUser(dataSource);
    await dataSource.query(
      `INSERT INTO saving_subscriptions (id, user_id, plan_id, months, target_amount,
           cashback_amount, currency, payout_period, status, auto_debit, card_id, idempotency_key)
       VALUES ($1, $2, 'bronze', 12, 600000, 60000, 'PEN', '2027-01', 'active', false, $3, $4)`,
      [randomUUID(), savingUser, randomUUID(), `ref-${randomUUID()}`],
    );
    referralInvitee = await insertTestUser(dataSource);
    await dataSource.query(
      `INSERT INTO referrals (invitee_id, inviter_id, reward_amount, currency)
       VALUES ($1, $2, 15000, 'PEN')`,
      [referralInvitee, await insertTestUser(dataSource)],
    );
  }

  async function seedCircle(cadenceId: CadenceId, state: State): Promise<string> {
    const id = randomUUID();
    const cadence = Cadence.parse(cadenceId);
    const turns = 4;
    const startsOn = cadence.isMonthly() ? '2026-11-01' : '2026-11-04';
    const terms = CircleTerms.create({
      payout: pen(1_200_000),
      turns,
      cadence,
      startsOn: LocalDate.parse(startsOn),
    });
    const running = state === 'contributing' || state === 'finished';
    await dataSource.query(
      `INSERT INTO circles (id, payout_amount, currency, turns, cadence, starts_on, cycle_state,
           current_period, current_turn, delinquency_grace_days, delinquency_late_fee_bps,
           delinquency_refund_penalty_bps)
       VALUES ($1, 1200000, 'PEN', $2, $3, $4::date, $5,
               $6::date, $7, $8, $9, $10)`,
      [
        id,
        turns,
        cadenceId,
        startsOn,
        state,
        state === 'contributing' ? '2026-11-01' : null,
        state === 'contributing' ? 1 : null,
        // La política solo está congelada en las que ya empezaron a aportar (COPAYNI-130).
        running ? TEST_DELINQUENCY.graceDays : null,
        running ? TEST_DELINQUENCY.lateFeeBps : null,
        running ? TEST_DELINQUENCY.refundPenaltyBps : null,
      ],
    );
    for (let position = 1; position <= turns; position += 1) {
      await dataSource.query(
        `INSERT INTO circle_memberships (id, circle_id, user_id, position, idempotency_key, price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          id,
          await insertTestUser(dataSource),
          position,
          `k-${id}-${position}`,
          JSON.stringify(toStoredPrice(priceOf(TEST_PRICING.quote(terms, position)))),
        ],
      );
    }
    if (state === 'contributing') await seedExpulsion(id, terms);
    return id;
  }

  /** Una expulsión con su mora, su deuda y su devolución: las tres cifras que faltan. */
  async function seedExpulsion(circleId: string, terms: CircleTerms): Promise<void> {
    const [member] = await dataSource.query<{ user_id: string }[]>(
      'SELECT user_id FROM circle_memberships WHERE circle_id = $1 ORDER BY position LIMIT 1',
      [circleId],
    );
    const installment = TEST_PRICING.quote(terms, 1).installments[0]!;
    const lateFee = installment.percentage(TEST_DELINQUENCY.lateFeeBps);
    await dataSource.query(
      `UPDATE circle_memberships SET expelled_at = now()
        WHERE circle_id = $1 AND user_id = $2`,
      [circleId, member!.user_id],
    );
    await dataSource.query(
      `INSERT INTO circle_expulsions (id, circle_id, user_id, position, period, expelled_on,
           overdue_amount, late_fee_amount, paid_amount, refund_amount, currency)
       VALUES ($1, $2, $3, 1, '2026-11-01', '2026-11-09', $4, $5, $6, $7, 'PEN')`,
      [
        randomUUID(),
        circleId,
        member!.user_id,
        installment.amount,
        lateFee.amount,
        installment.amount,
        installment.amount - installment.percentage(TEST_DELINQUENCY.refundPenaltyBps).amount,
      ],
    );
  }

  /**
   * La huella: las nueve cifras que el alcance nombra, leídas de la base tal como las verá quien
   * las audite. Se ordena para que la comparación no dependa del orden de las filas.
   */
  async function fingerprint(): Promise<Figures[]> {
    const rows = await dataSource.query<Figures[]>(
      `SELECT c.id AS "circleId", c.cadence, c.cycle_state AS state,
              (c.payout_amount / c.turns)::int AS "baseInstallment",
              (m.price->>'fee')::int AS fee,
              (m.price->>'discount')::int AS discount,
              (m.price->>'adminFee')::int AS "adminFee",
              COALESCE((m.price->>'retention')::int, 0) AS retention,
              (m.price->>'netPayout')::int AS "netPayout",
              e.late_fee_amount::int AS "lateFee",
              e.overdue_amount::int AS debt,
              e.refund_amount::int AS refund,
              c.delinquency_grace_days AS "graceDays",
              c.delinquency_late_fee_bps AS "lateFeeBps",
              c.delinquency_refund_penalty_bps AS "refundPenaltyBps"
         FROM circles c
         JOIN circle_memberships m ON m.circle_id = c.id
         LEFT JOIN circle_expulsions e ON e.circle_id = c.id AND e.user_id = m.user_id
        WHERE c.id = ANY($1::uuid[])
        ORDER BY c.cadence, c.cycle_state, m.position`,
      [circleIds],
    );
    return rows;
  }

  /** Lo que el ahorro y los referidos congelaron al aceptar. */
  async function frozenAmounts(): Promise<{ cashback: number; reward: number }> {
    const [saving] = await dataSource.query<{ cashback: number }[]>(
      'SELECT cashback_amount::int AS cashback FROM saving_subscriptions WHERE user_id = $1',
      [savingUser],
    );
    const [referral] = await dataSource.query<{ reward: number }[]>(
      'SELECT reward_amount::int AS reward FROM referrals WHERE invitee_id = $1',
      [referralInvitee],
    );
    return { cashback: saving!.cashback, reward: referral!.reward };
  }

  const publish = (key: string, value: string, effectiveFrom: string) =>
    versions.publish({
      parameterKey: key,
      value,
      effectiveFrom: LocalDate.parse(effectiveFrom),
      proposedBy: 'riesgo@ayni.local',
      approvedBy: 'super@ayni.local',
      reason: 'Publicación de la prueba de referencia de COPAYNI-138',
    });

  /** Mañana en la zona del negocio: la base rechaza una vigencia anterior a la publicación. */
  const tomorrow = (): string => {
    const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
  };

  it('el juego cubre las tres cadencias en los cuatro estados', async () => {
    const figures = await fingerprint();

    expect(new Set(figures.map(({ cadence }) => cadence))).toEqual(
      new Set(['monthly', 'biweekly', 'weekly']),
    );
    expect(new Set(figures.map(({ state }) => state))).toEqual(new Set(STATES));
    // 3 cadencias × 4 estados × 4 turnos.
    expect(figures).toHaveLength(48);
    // Y las que aportan tienen su política congelada; las demás, no (COPAYNI-130).
    for (const row of figures) {
      const running = row.state === 'contributing' || row.state === 'finished';
      expect(row.graceDays === null).toBe(!running);
    }
  });

  it('la huella es estable: medirla dos veces da lo mismo', async () => {
    // Si esto falla, la prueba no puede demostrar nada de lo que sigue.
    expect(await fingerprint()).toEqual(await fingerprint());
  });

  it('publicar una versión del grupo congelado no mueve ninguna cifra', async () => {
    const before = await fingerprint();
    const amountsBefore = await frozenAmounts();

    await publish(KEYS.frozen, '2500', tomorrow());

    expect(await fingerprint()).toEqual(before);
    expect(await frozenAmounts()).toEqual(amountsBefore);
  });

  it('publicar una versión del grupo que se relee no mueve la política de ninguna junta fijada', async () => {
    const before = await fingerprint();

    await publish(KEYS.runtime, 'biweekly:3,weekly:2', tomorrow());

    const after = await fingerprint();
    expect(after).toEqual(before);
    // Explícito, porque es el grupo con riesgo real de retroactividad.
    for (const row of after.filter(({ graceDays }) => graceDays !== null)) {
      expect(row.graceDays).toBe(TEST_DELINQUENCY.graceDays);
      expect(row.lateFeeBps).toBe(TEST_DELINQUENCY.lateFeeBps);
      expect(row.refundPenaltyBps).toBe(TEST_DELINQUENCY.refundPenaltyBps);
    }
  });

  it('publicar una versión de la puerta de entrada cambia la oferta y nada en curso', async () => {
    const before = await fingerprint();
    const effectiveFrom = tomorrow();

    await publish(KEYS.gate, '200000000', effectiveFrom);

    expect(await fingerprint()).toEqual(before);
    // Y aquí sí tiene que notarse: es la única de las tres donde publicar debe cambiar algo.
    const resolve = (date: string) =>
      new BusinessParametersService(versions, ENVIRONMENT, new TestClock(at(date)));
    await expect(resolve('2026-01-01').valueOf(KEYS.gate)).resolves.toBe('100000000');
    await expect(resolve(effectiveFrom).valueOf(KEYS.gate)).resolves.toBe('200000000');
  });

  it('con tres versiones publicadas, la huella sigue siendo la del principio', async () => {
    // El cierre de la prueba: las tres publicaciones anteriores conviven y nada se movió.
    const [published] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM business_parameter_versions
        WHERE parameter_key = ANY($1::text[])`,
      [[KEYS.frozen, KEYS.runtime, KEYS.gate]],
    );
    expect(published?.count).toBe(3);

    const figures = await fingerprint();
    expect(figures).toHaveLength(48);
    for (const row of figures) {
      expect(row.baseInstallment).toBe(300_000);
      expect(row.netPayout).toBeGreaterThan(0);
    }
  });
});
