import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { maskName } from '../../../../../shared/domain/services/mask-pii';
import { Money } from '../../../../../shared/domain/value-objects/money';
import { ValidationError } from '../../../../../shared/errors/app-error';
import { isUuid } from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type DelinquencyPage,
  type DelinquencyQueryPort,
  type DelinquencyView,
  type StoredDebt,
} from '../../../application/use-cases/admin-delinquency.use-cases';
import { fromStoredPrice, type StoredSlotPrice } from './slot-price.mapper';

/** Una deuda con los insumos del desglose: la expulsión, el precio congelado y el cronograma. */
interface DebtRow {
  id: string;
  circle_id: string;
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  period: string;
  expelled_on: string;
  position: number;
  overdue_amount: string;
  late_fee_amount: string;
  currency: string;
  settled_at: Date | null;
  written_off_at: Date | null;
  paid_amount: string | null;
  refund_amount: string | null;
  refund_frozen_at: Date | null;
  refunded_at: Date | null;
  reverted_at: Date | null;
  /** La cuota `defaulted` que causó la expulsión; `null` si ya se revirtió o se pagó. */
  installment_id: string | null;
  /** La retención que la expulsión movió al fondo, leída del ledger; `0` si no hubo. */
  retention_applied: string;
  /** Otro miembro ocupa ese turno (COPAYNI-59): la reversión sería imposible. */
  turn_taken: boolean;
  price: StoredSlotPrice | null;
  starts_on: string;
  cadence: string;
  turns: number;
  cycle_state: string;
}

interface Row {
  id: string;
  circle_id: string;
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  period: string;
  date: string;
  amount: string;
  late_fee: string | null;
  waived: string | null;
  written_off: string | null;
  written_off_at: Date | null;
  refund_frozen_at: Date | null;
  reverted_at: Date | null;
  currency: string;
  settled_at: Date | null;
  grace_ends_on: string | null;
  sort_text: string;
}

/**
 * Lo condonado por deuda (COPAYNI-143). Se agrega una sola vez y se une a la expulsión: sumar
 * dentro del SELECT de cada vista multiplicaría las filas por condonación.
 */
const WAIVED = `
        LEFT JOIN (SELECT expulsion_id, sum(amount) AS waived
                     FROM delinquency_waivers GROUP BY expulsion_id) w ON w.expulsion_id = e.id`;

/** Lo quitado por deuda (COPAYNI-144). Mismo motivo que `WAIVED` para agregarlo antes de unir. */
const WRITTEN_OFF = `
        LEFT JOIN (SELECT expulsion_id, sum(amount) AS written_off
                     FROM debt_writeoffs GROUP BY expulsion_id) o ON o.expulsion_id = e.id`;

/** Las dos excepciones juntas: toda vista con deuda las une igual. */
const EXCEPTIONS = `${WAIVED}${WRITTEN_OFF}`;

/**
 * Lo pendiente de una fila con deuda: lo guardado menos lo condonado y lo quitado, y **cero** si
 * la expulsión se revirtió (COPAYNI-146). Las excepciones restan de una deuda que existe; una
 * reversión dice que no debió existir, así que no resta: anula.
 */
const PENDING_DEBT =
  '(CASE WHEN v.reverted_at IS NOT NULL THEN 0 ELSE' +
  ' coalesce(v.amount::bigint, 0) + coalesce(v.late_fee::bigint, 0)' +
  ' - coalesce(v.waived::bigint, 0) - coalesce(v.written_off::bigint, 0) END)';

/** Lo pendiente de una devolución: lo mismo, pero una revertida ya no tiene nada que devolver. */
const PENDING_REFUND =
  '(CASE WHEN v.reverted_at IS NOT NULL THEN 0 ELSE coalesce(v.amount::bigint, 0) END)';

/**
 * Cada vista es un SELECT con las mismas columnas. `$1` es hoy y `$2` los días de gracia; las vistas
 * que no los usan los nombran igual (`IS NOT NULL`) para que PostgreSQL conozca su tipo. El orden
 * es de lo más reciente a lo más antiguo (`sort_text` exacto, como texto, para el cursor).
 *
 * `pending` es la expresión que se suma por moneda. Donde hay cargo por mora **resta lo condonado**
 * (COPAYNI-143): el total de la vista es lo que queda por cobrar, aunque cada fila siga mostrando
 * el cargo que la regla aplicó.
 */
const VIEWS: Record<DelinquencyView, { from: string; pending: string }> = {
  // Cuotas vencidas sin pagar que siguen dentro de la gracia (el miembro no fue expulsado).
  grace: {
    from: `
      SELECT i.id, i.circle_id, i.user_id, u.first_name, u.last_name,
             to_char(i.period, 'YYYY-MM') AS period, to_char(i.due_on, 'YYYY-MM-DD') AS date,
             i.amount::text AS amount, NULL::text AS late_fee, NULL::text AS waived,
             NULL::text AS written_off, NULL::timestamptz AS written_off_at,
             NULL::timestamptz AS refund_frozen_at, NULL::timestamptz AS reverted_at,
             i.currency, NULL::timestamptz AS settled_at,
             to_char(i.due_on + $2::int, 'YYYY-MM-DD') AS grace_ends_on,
             to_char(i.due_on, 'YYYY-MM-DD') AS sort_text
        FROM circle_installments i
        JOIN users u ON u.id = i.user_id
        JOIN circle_memberships m ON m.circle_id = i.circle_id AND m.user_id = i.user_id
       WHERE i.status = 'overdue' AND m.expelled_at IS NULL AND i.due_on + $2::int >= $1::date`,
    pending: 'coalesce(v.amount::bigint, 0)',
  },
  expelled: {
    from: `
      SELECT e.id, e.circle_id, e.user_id, u.first_name, u.last_name,
             to_char(e.period, 'YYYY-MM') AS period, to_char(e.expelled_on, 'YYYY-MM-DD') AS date,
             e.overdue_amount::text AS amount, e.late_fee_amount::text AS late_fee,
             w.waived::text AS waived, o.written_off::text AS written_off, e.written_off_at,
             e.refund_frozen_at, e.reverted_at, e.currency, e.settled_at,
             NULL::text AS grace_ends_on,
             to_char(e.expelled_on, 'YYYY-MM-DD') AS sort_text
        FROM circle_expulsions e JOIN users u ON u.id = e.user_id${EXCEPTIONS}
       WHERE $1::date IS NOT NULL AND $2::int IS NOT NULL`,
    pending: PENDING_DEBT,
  },
  // Lo vencido más el cargo por mora de los expulsados, saldado o no.
  debts: {
    from: `
      SELECT e.id, e.circle_id, e.user_id, u.first_name, u.last_name,
             to_char(e.period, 'YYYY-MM') AS period, to_char(e.expelled_on, 'YYYY-MM-DD') AS date,
             e.overdue_amount::text AS amount, e.late_fee_amount::text AS late_fee,
             w.waived::text AS waived, o.written_off::text AS written_off, e.written_off_at,
             e.refund_frozen_at, e.reverted_at, e.currency, e.settled_at,
             NULL::text AS grace_ends_on,
             to_char(e.expelled_on, 'YYYY-MM-DD') AS sort_text
        FROM circle_expulsions e JOIN users u ON u.id = e.user_id${EXCEPTIONS}
       WHERE e.overdue_amount + e.late_fee_amount > 0 AND $1::date IS NOT NULL
         AND $2::int IS NOT NULL`,
    pending: PENDING_DEBT,
  },
  // Cuotas a devolver a quien fue expulsado antes de su turno.
  refunds: {
    from: `
      SELECT e.id, e.circle_id, e.user_id, u.first_name, u.last_name,
             to_char(e.period, 'YYYY-MM') AS period, to_char(e.expelled_on, 'YYYY-MM-DD') AS date,
             e.refund_amount::text AS amount, NULL::text AS late_fee, NULL::text AS waived,
             NULL::text AS written_off, NULL::timestamptz AS written_off_at,
             e.refund_frozen_at, e.reverted_at, e.currency,
             e.refunded_at AS settled_at, NULL::text AS grace_ends_on,
             to_char(e.expelled_on, 'YYYY-MM-DD') AS sort_text
        FROM circle_expulsions e JOIN users u ON u.id = e.user_id
       WHERE e.refund_amount > 0 AND $1::date IS NOT NULL AND $2::int IS NOT NULL`,
    pending: PENDING_REFUND,
  },
};

const encodeCursor = (row: Row): string =>
  Buffer.from(`${row.sort_text}|${row.id}`).toString('base64url');

function decodeCursor(cursor: string): { sort: string; id: string } {
  const [sort, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!sort || !id || !isUuid(id) || !/^\d{4}-\d{2}-\d{2}$/.test(sort)) {
    throw new ValidationError('El cursor no es válido', { cursor: 'invalid' });
  }
  return { sort, id };
}

@Injectable()
export class SqlDelinquencyQuery implements DelinquencyQueryPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async list(filter: {
    view: DelinquencyView;
    today: string;
    graceDays: number;
    limit: number;
    cursor: string | null;
  }): Promise<DelinquencyPage> {
    const view = VIEWS[filter.view];
    const params: unknown[] = [filter.today, filter.graceDays];
    let after = '';
    if (filter.cursor) {
      const { sort, id } = decodeCursor(filter.cursor);
      params.push(sort, id);
      after = 'WHERE (v.sort_text, v.id) < ($3, $4::uuid)';
    }
    params.push(filter.limit + 1);
    const rows = await this.dataSource.query<Row[]>(
      `SELECT v.* FROM (${view.from}) v ${after}
        ORDER BY v.sort_text DESC, v.id DESC LIMIT $${params.length}`,
      params,
    );
    // Los dos totales salen de la **misma** subconsulta: pedirlos por separado dejaría que una
    // quita aprobada entre medias apareciera en uno y no en el otro.
    const totals = await this.dataSource.query<
      { currency: string; pending: string; written_off: string }[]
    >(
      `SELECT v.currency, sum(${view.pending})::text AS pending,
              sum(coalesce(v.written_off::bigint, 0))::text AS written_off
         FROM (${view.from}) v WHERE v.settled_at IS NULL AND v.reverted_at IS NULL
        GROUP BY v.currency ORDER BY v.currency`,
      [filter.today, filter.graceDays],
    );
    const items = rows.slice(0, filter.limit);
    return {
      items: items.map((row) => {
        const currency = row.currency.trim();
        return {
          id: row.id,
          circleId: row.circle_id,
          member: { userId: row.user_id, name: maskName(row.first_name, row.last_name) },
          period: row.period,
          date: row.date,
          amount: Money.of(Number(row.amount ?? 0), currency),
          lateFee: row.late_fee === null ? null : Money.of(Number(row.late_fee), currency),
          waived: row.late_fee === null ? null : Money.of(Number(row.waived ?? 0), currency),
          writtenOff:
            row.late_fee === null ? null : Money.of(Number(row.written_off ?? 0), currency),
          writtenOffAt: row.written_off_at ? new Date(row.written_off_at) : null,
          refundFrozenAt: row.refund_frozen_at ? new Date(row.refund_frozen_at) : null,
          revertedAt: row.reverted_at ? new Date(row.reverted_at) : null,
          settledAt: row.settled_at ? new Date(row.settled_at) : null,
          graceEndsOn: row.grace_ends_on,
        };
      }),
      nextCursor: rows.length > filter.limit ? encodeCursor(items.at(-1)!) : null,
      pending: totals.map(({ currency, pending }) => Money.of(Number(pending), currency.trim())),
      writtenOff: totals
        .filter(({ written_off: amount }) => Number(amount) > 0)
        .map(({ currency, written_off: amount }) => Money.of(Number(amount), currency.trim())),
    };
  }

  /**
   * Los insumos del desglose de una deuda (COPAYNI-142).
   *
   * El `LEFT JOIN` a la membresía es deliberado y es una guarda: una expulsión siempre tiene
   * membresía y `price` es `NOT NULL` desde COPAYNI-131, así que no debería faltar. Si faltara,
   * perder la fila entera dejaría la deuda sin detalle **ni total**, que es peor que un detalle
   * ausente; con el `LEFT JOIN` se entrega el total y el desglose se omite.
   */
  async debt(expulsionId: string): Promise<StoredDebt | null> {
    if (!isUuid(expulsionId)) return null;
    const [row] = await this.dataSource.query<DebtRow[]>(
      `SELECT e.id, e.circle_id, e.user_id, u.first_name, u.last_name,
              to_char(e.period, 'YYYY-MM') AS period,
              to_char(e.expelled_on, 'YYYY-MM-DD') AS expelled_on,
              e.position, e.overdue_amount::text AS overdue_amount,
              e.late_fee_amount::text AS late_fee_amount, e.currency, e.settled_at,
              e.written_off_at, e.refund_frozen_at, e.refunded_at, e.reverted_at,
              e.paid_amount::text AS paid_amount, e.refund_amount::text AS refund_amount,
              m.price, to_char(c.starts_on, 'YYYY-MM-DD') AS starts_on, c.cadence, c.turns,
              c.cycle_state,
              -- La cuota que causó la expulsión: al expulsar sale del ciclo, así que no puede
              -- tener más de una impaga en esa junta. Revertirla la devuelve a cobrable, y por
              -- eso esta columna queda vacía después.
              (SELECT i.id FROM circle_installments i
                WHERE i.circle_id = e.circle_id AND i.user_id = e.user_id
                  AND i.status = 'defaulted' LIMIT 1) AS installment_id,
              -- Lo que la retención movió al fondo, leído del ledger y no recalculado: el precio
              -- del slot guarda la retención del turno, no la parte que se llegó a aplicar.
              coalesce((SELECT -sum(le.amount) FROM ledger_entries le
                         WHERE le.transaction_key = 'retention_to_fund:' || e.circle_id
                               || ':' || e.user_id
                           AND le.account = 'retention_held'), 0)::text AS retention_applied,
              EXISTS (SELECT 1 FROM circle_memberships m2
                       WHERE m2.circle_id = e.circle_id AND m2.position = e.position
                         AND m2.expelled_at IS NULL) AS turn_taken
         FROM circle_expulsions e
         JOIN users u ON u.id = e.user_id
         JOIN circles c ON c.id = e.circle_id
         LEFT JOIN circle_memberships m ON m.circle_id = e.circle_id AND m.user_id = e.user_id
        WHERE e.id = $1::uuid`,
      [expulsionId],
    );
    if (!row) return null;
    const currency = row.currency.trim();
    const price = row.price ? fromStoredPrice(row.price) : null;
    return {
      id: row.id,
      circleId: row.circle_id,
      member: { userId: row.user_id, name: maskName(row.first_name, row.last_name) },
      period: row.period,
      expelledOn: row.expelled_on,
      position: row.position,
      overdue: Money.of(Number(row.overdue_amount), currency),
      lateFee: Money.of(Number(row.late_fee_amount), currency),
      settledAt: row.settled_at ? new Date(row.settled_at) : null,
      writtenOffAt: row.written_off_at ? new Date(row.written_off_at) : null,
      // Los dos van juntos o no van: quien ya cobró el pozo no tiene ni lo uno ni lo otro, y medio
      // par dejaría la comprobación del piso leyendo una devolución sin saber sobre qué base.
      paid: row.paid_amount === null ? null : Money.of(Number(row.paid_amount), currency),
      refund: row.refund_amount === null ? null : Money.of(Number(row.refund_amount), currency),
      refundFrozenAt: row.refund_frozen_at ? new Date(row.refund_frozen_at) : null,
      refundedAt: row.refunded_at ? new Date(row.refunded_at) : null,
      revertedAt: row.reverted_at ? new Date(row.reverted_at) : null,
      installmentId: row.installment_id,
      retentionApplied: Money.of(Number(row.retention_applied), currency),
      turnTaken: row.turn_taken,
      installments: price?.installments ?? null,
      retention: price?.retention ?? Money.zero(currency),
      startsOn: row.starts_on,
      cadence: row.cadence.trim(),
      turns: row.turns,
      cycleState: row.cycle_state.trim(),
    };
  }
}
