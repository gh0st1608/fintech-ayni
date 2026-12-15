import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type Repository } from 'typeorm';

import { LocalDate } from '../../../../../shared/domain/value-objects/local-date';
import { Money } from '../../../../../shared/domain/value-objects/money';
import { NotFoundError } from '../../../../../shared/errors/app-error';
import {
  isUuid,
  PG_FOREIGN_KEY_VIOLATION,
  PG_UNIQUE_VIOLATION,
  violatedConstraint,
} from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type BasketGuard,
  type CircleRepositoryPort,
  IdempotencyKeyExistsError,
  InvalidCursorError,
  type JoinableCircleCriteria,
  type MembershipPage,
  type MembershipsQuery,
  type OpenCirclesCriteria,
  type OriginatedCirclesCriteria,
} from '../../../application/ports/circle-repository.port';
import {
  AlreadyMemberError,
  Circle,
  type Membership,
  type RunningCircle,
  SlotTakenError,
} from '../../../domain/entities/circle';
import { assertBasketRoom } from '../../../domain/services/basket-limit';
import { payoutWindow } from '../../../domain/services/circle-matching';
import { Cadence } from '../../../domain/value-objects/cadence';
import { CircleTerms } from '../../../domain/value-objects/circle-terms';
import {
  DISCOVERABLE_VISIBILITIES,
  parseCircleVisibility,
} from '../../../domain/value-objects/circle-visibility';
import { CircleMembershipEntity } from './circle-membership.entity';
import { CircleEntity } from './circle.entity';
import { insertCircle, membershipRow } from './insert-circle';
import { basketLockKey, countOpenOriginated } from './open-baskets.sql';
import { fromStoredPrice, type StoredSlotPrice } from './slot-price.mapper';

/** Cada índice único de circle_memberships corresponde a un error del puerto. */
const UNIQUE_CONSTRAINT_ERRORS: Record<string, () => Error> = {
  uq_circle_memberships_position: () => new SlotTakenError(),
  uq_circle_memberships_user: () => new AlreadyMemberError(),
  uq_circle_memberships_idempotency_key: () => new IdempotencyKeyExistsError(),
  uq_circle_memberships_user_idempotency_key: () => new IdempotencyKeyExistsError(),
};

interface MemberCircleRow {
  membership_id: string;
  /** `created_at::text`: conserva los microsegundos, que un Date de JS perdería en el cursor. */
  joined_at: string;
  position: number;
  price: StoredSlotPrice | null;
  expelled: boolean;
  circle_id: string;
  payout_amount: string;
  currency: string;
  turns: number;
  cadence: string;
  starts_on: string;
  visibility: string;
}

interface Keyset {
  joinedAt: string;
  membershipId: string;
}

const TIMESTAMPTZ = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;

/** Cursor opaco para el cliente: la posición (fecha de unión, id) de la última membresía. */
const encodeCursor = (keyset: Keyset): string =>
  Buffer.from(JSON.stringify([keyset.joinedAt, keyset.membershipId])).toString('base64url');

function decodeCursor(cursor: string): Keyset {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(parsed) && parsed.length === 2) {
      const [joinedAt, membershipId] = parsed as unknown[];
      if (
        typeof joinedAt === 'string' &&
        TIMESTAMPTZ.test(joinedAt) &&
        typeof membershipId === 'string' &&
        isUuid(membershipId)
      ) {
        return { joinedAt, membershipId };
      }
    }
  } catch {
    // Cae al error de abajo: un cursor que no es JSON no lo generó este repositorio.
  }
  throw new InvalidCursorError();
}

/** CircleRepositoryPort sobre PostgreSQL. Las entidades no salen de este adaptador. */
@Injectable()
export class TypeOrmCircleRepository implements CircleRepositoryPort {
  constructor(
    @InjectRepository(CircleEntity) private readonly circles: Repository<CircleEntity>,
    @InjectRepository(CircleMembershipEntity)
    private readonly memberships: Repository<CircleMembershipEntity>,
  ) {}

  async findById(id: string): Promise<Circle | null> {
    if (!isUuid(id)) return null;
    const row = await this.circles.findOne({ where: { id }, relations: { memberships: true } });
    if (!row) return null;
    if (row.cycleState !== 'contributing') return TypeOrmCircleRepository.toDomain(row, null);
    // Vacantes (COPAYNI-59): turnos de expulsados antes de cobrar que nadie volvió a tomar.
    const vacancies = await this.circles.query<{ position: number }[]>(
      `SELECT DISTINCT e.position FROM circle_expulsions e
        WHERE e.circle_id = $1 AND e.paid_amount IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM circle_memberships m
                               WHERE m.circle_id = e.circle_id AND m.position = e.position
                                     AND m.expelled_at IS NULL)
        ORDER BY e.position`,
      [id],
    );
    return TypeOrmCircleRepository.toDomain(row, {
      vacancies: vacancies.map(({ position }) => position),
    });
  }

  async listMemberships(query: MembershipsQuery): Promise<MembershipPage> {
    const { userId, status, limit } = query;
    const after = query.cursor === null ? null : decodeCursor(query.cursor);
    if (!isUuid(userId)) return { items: [], nextCursor: null };

    const params: unknown[] = [userId, limit + 1];
    let keyset = '';
    if (after) {
      params.push(after.joinedAt, after.membershipId);
      keyset = 'AND (m.created_at, m.id) < ($3::timestamptz, $4::uuid)';
    }
    const rows = await this.memberships.query<MemberCircleRow[]>(
      `SELECT m.id AS membership_id, m.created_at::text AS joined_at, m.position, m.price,
              m.expelled_at IS NOT NULL AS expelled, c.id AS circle_id, c.payout_amount::text AS payout_amount, c.currency, c.turns, c.cadence,
              to_char(c.starts_on, 'YYYY-MM-DD') AS starts_on, c.visibility
         FROM circle_memberships m
         JOIN circles c ON c.id = m.circle_id
        WHERE m.user_id = $1
              AND ${status === 'finished' ? '' : 'NOT'} (c.cycle_state = 'finished' OR m.expelled_at IS NOT NULL)
              ${keyset}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $2`,
      params,
    );

    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((row) => ({
        circleId: row.circle_id,
        terms: CircleTerms.create({
          payout: Money.of(Number(row.payout_amount), row.currency),
          turns: row.turns,
          cadence: Cadence.parse(row.cadence),
          startsOn: LocalDate.parse(row.starts_on),
        }),
        position: row.position,
        ...(row.price && { price: fromStoredPrice(row.price) }),
        joinedAt: new Date(row.joined_at),
        expelled: row.expelled,
        visibility: parseCircleVisibility(row.visibility),
      })),
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ joinedAt: last.joined_at, membershipId: last.membership_id })
          : null,
    };
  }

  async findByMembershipKey(userId: string, idempotencyKey: string): Promise<Circle | null> {
    if (!isUuid(userId)) return null;
    const row = await this.memberships.findOne({
      select: { circleId: true },
      where: { userId, idempotencyKey },
    });
    return row ? this.findById(row.circleId) : null;
  }

  async findNearestJoinable(criteria: JoinableCircleCriteria): Promise<Circle | null> {
    const { payout, months, cadence, startsAfter, userId } = criteria;
    const window = payoutWindow(payout, criteria.payoutToleranceBps ?? 0);
    const row = await this.joinable(startsAfter, userId)
      /*
       * Una franja y no una igualdad (COPAYNI-155). Con margen cero la franja tiene un solo
       * punto y la consulta vuelve a ser la igualdad de antes, así que el camino es uno solo:
       * no hay una rama «exacta» que pueda divergir de la rama «cercana».
       */
      .andWhere('circle.payout_amount BETWEEN :minAmount AND :maxAmount', {
        minAmount: window.min.amount,
        maxAmount: window.max.amount,
      })
      // La moneda nunca se estira: dos pozos de distinta moneda no son comparables.
      .andWhere('circle.currency = :currency', { currency: payout.currency })
      .andWhere('circle.turns = :turns', { turns: months })
      // La cadencia es parte de la clave (COPAYNI-114): un círculo de otra frecuencia no vale,
      // aunque coincida en pozo, turnos y moneda.
      .andWhere('circle.cadence = :cadence', { cadence: cadence.id })
      /*
       * Cercanía antes que antigüedad, **delante** del orden que trae `joinable()`, que pasa a
       * ser el desempate. `abs` sobre la diferencia es lo que convierte «la más antigua con este
       * pozo» en «la de pozo más parecido, y entre esas la más antigua».
       */
      .orderBy('abs(circle.payout_amount - :requested)', 'ASC')
      .addOrderBy('circle.created_at', 'ASC')
      .addOrderBy('circle.id', 'ASC')
      .setParameter('requested', payout.amount)
      .limit(1)
      .getRawOne<{ id: string }>();
    return row ? this.findById(row.id) : null;
  }

  async listJoinable(criteria: OpenCirclesCriteria): Promise<Circle[]> {
    const query = this.joinable(criteria.startsAfter, criteria.userId, true);
    // La cadencia sí se puede filtrar aquí (COPAYNI-147): es una columna, no una regla derivada.
    // Una lista vacía no se traduce a `IN ()`, que en SQL no vale y además significaría «ninguna».
    if (criteria.cadences && criteria.cadences.length > 0) {
      query.andWhere('circle.cadence IN (:...cadences)', { cadences: criteria.cadences });
    }
    const rows = await query
      .limit(criteria.limit)
      .offset(criteria.offset ?? 0)
      .getRawMany<{ id: string }>();
    const circles = await Promise.all(rows.map(({ id }) => this.findById(id)));
    return circles.filter((circle): circle is Circle => circle !== null);
  }

  /**
   * Círculos que no empezaron, no están llenos y no tienen al usuario, del más antiguo al más
   * nuevo. Con `withVacancies`, también los en curso con un turno vacante (COPAYNI-59).
   *
   * Y solo los **públicos** (COPAYNI-160). La exclusión de las juntas privadas vive aquí y no en
   * los casos de uso porque este constructor es el único camino por el que pasan tanto el
   * carrusel de recomendadas (`listJoinable`) como el emparejamiento automático
   * (`findNearestJoinable`), así que un camino de descubrimiento nuevo la hereda sin acordarse de
   * nada. Un filtro en `ListRecommendedCirclesUseCase` habría dejado abierto el emparejamiento,
   * que es justo el que une a desconocidos sin que nadie elija la junta.
   *
   * Lista blanca (`IN`) y no `<> 'private'`: si mañana aparece una tercera visibilidad y nadie
   * toca esto, la junta nueva se queda fuera del descubrimiento —molesto y visible— en vez de
   * ofrecerse a desconocidos, que es el fallo que no se ve hasta que ya pasó.
   */
  private joinable(startsAfter: LocalDate, userId: string, withVacancies = false) {
    // Todavía no arrancó: su primer cobro es posterior a esa fecha. Antes se comparaba contra el
    // primer día del mes siguiente, que para una junta mensual del día 1 es la misma respuesta y
    // para una semanal que arranca dentro del mes la dejaba fuera (COPAYNI-114).
    const notStarted = `(circle.starts_on > :firstAllowed
      AND (SELECT count(*) FROM circle_memberships m WHERE m.circle_id = circle.id) < circle.turns)`;
    const withVacancy = `(circle.cycle_state = 'contributing' AND EXISTS (
      SELECT 1 FROM circle_expulsions e
       WHERE e.circle_id = circle.id AND e.paid_amount IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM circle_memberships m
                              WHERE m.circle_id = circle.id AND m.position = e.position
                                    AND m.expelled_at IS NULL)))`;
    return this.circles
      .createQueryBuilder('circle')
      .select('circle.id', 'id')
      .where(withVacancies ? `(${notStarted} OR ${withVacancy})` : notStarted, {
        firstAllowed: startsAfter.toString(),
      })
      .andWhere(
        'NOT EXISTS (SELECT 1 FROM circle_memberships m WHERE m.circle_id = circle.id AND m.user_id::text = :userId)',
        { userId },
      )
      .andWhere('circle.visibility IN (:...discoverable)', {
        discoverable: [...DISCOVERABLE_VISIBILITIES],
      })
      .orderBy('circle.created_at', 'ASC')
      .addOrderBy('circle.id', 'ASC');
  }

  /**
   * Cuántas juntas de esa cesta originó el usuario y siguen abiertas (COPAYNI-156).
   *
   * Las mismas dos condiciones de «abierta» que `joinable()`: no arrancó y no está llena. Lo que
   * cambia es de quién son —`originated_by`, y no quién es miembro— y que la cesta se exige
   * completa, porque el tope es por cesta y no por pozo parecido: un margen de emparejamiento
   * (COPAYNI-155) decide a qué junta se dirige a alguien, no cuántas puede abrir.
   *
   * `originated_by::text` por lo mismo que en `joinable()`: la columna es `uuid` y los
   * identificadores de las pruebas no lo son.
   *
   * Las **privadas no consumen el tope** (COPAYNI-160). El tope existe para que una persona no
   * fragmente el pool público abriendo juntas que luego nadie llena; una junta privada no está en
   * ese pool, no compite por desconocidos y su grupo ya existe. Contarla castigaría a quien
   * organiza a su familia por un problema de densidad que no está causando. Con la misma lista
   * blanca que `joinable()` a propósito: las dos preguntas son «¿llega esta junta a
   * desconocidos?», así que una visibilidad nueva las contesta a la vez o ninguna.
   */
  countOpenOriginated(criteria: OriginatedCirclesCriteria): Promise<number> {
    return countOpenOriginated(this.circles.manager, criteria);
  }

  async create(circle: Circle, guard?: BasketGuard): Promise<void> {
    try {
      await this.insertCircle(circle, guard);
    } catch (error) {
      // El círculo es nuevo: solo puede chocar con otra membresía del usuario con la misma clave.
      if (
        violatedConstraint(error, PG_UNIQUE_VIOLATION) ===
        'uq_circle_memberships_user_idempotency_key'
      ) {
        throw new IdempotencyKeyExistsError();
      }
      throw error;
    }
  }

  /**
   * Libera el turno de una membresía sin firmar (COPAYNI-89). Solo borra si el círculo no empezó
   * a cobrar: en uno en curso el turno ya tiene cuotas y payouts, y quitarlo rompería el ciclo.
   */
  async removeMembership(circleId: string, userId: string): Promise<boolean> {
    if (!isUuid(circleId) || !isUuid(userId)) return false;
    const [, removed] = await this.circles.manager.query<[unknown, number]>(
      `DELETE FROM circle_memberships m
         WHERE m.circle_id = $1 AND m.user_id = $2
           AND NOT EXISTS (SELECT 1 FROM circle_installments i WHERE i.circle_id = m.circle_id)`,
      [circleId, userId],
    );
    return removed === 1;
  }

  private async insertCircle(circle: Circle, guard?: BasketGuard): Promise<void> {
    // La escritura vive en su propio módulo desde COPAYNI-157: la junta que nace de una cola se
    // escribe dentro de la transacción que convierte las esperas, y tiene que ser este mismo par
    // de `INSERT` y no una copia.
    await this.circles.manager.transaction(async (manager) => {
      /*
       * El tope de cesta, bajo cerrojo y en la misma transacción que inserta (COPAYNI-156).
       *
       * El cerrojo es **por cesta** y no por persona: lo que hay que serializar es «abrir una
       * junta con estas condiciones», que es donde dos peticiones se pisan. Y el conteo va
       * **después** de tomarlo, porque es lo único que hace que la segunda petición vea la junta
       * que creó la primera; contar antes es exactamente el fallo que esto cierra.
       */
      if (guard) {
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          basketLockKey(guard.criteria),
        ]);
        assertBasketRoom(await countOpenOriginated(manager, guard.criteria), guard.limit);
      }
      await insertCircle(manager, circle);
    });
  }

  async addMembership(circleId: string, membership: Membership): Promise<void> {
    try {
      await this.memberships.manager.transaction(async (manager) => {
        // El bloqueo del ciclo (COPAYNI-56): quien toma una vacante no se intercala con la tarea
        // diaria, que bloquea el círculo mientras lo avanza.
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [circleId]);
        await manager.insert(CircleMembershipEntity, membershipRow(circleId, membership));
      });
    } catch (error) {
      const unique = violatedConstraint(error, PG_UNIQUE_VIOLATION);
      const mapped = unique === undefined ? undefined : UNIQUE_CONSTRAINT_ERRORS[unique];
      if (mapped) {
        // Si el mismo pedido llega dos veces a la vez, PostgreSQL puede reportar primero el
        // índice del slot o del usuario: la clave ya guardada indica que es un reintento.
        const sameKey = await this.memberships.existsBy({
          userId: membership.userId,
          idempotencyKey: membership.idempotencyKey,
        });
        throw sameKey ? new IdempotencyKeyExistsError() : mapped();
      }
      // Nombre que PostgreSQL da a la clave foránea de la migración CreateCircles.
      if (
        violatedConstraint(error, PG_FOREIGN_KEY_VIOLATION) === 'circle_memberships_circle_id_fkey'
      ) {
        throw new NotFoundError('No se encontró el círculo', 'CIRCLE_NOT_FOUND');
      }
      throw error;
    }
  }

  /** Las membresías de los expulsados no cuentan: su turno queda vacante (COPAYNI-59). */
  static toDomain(row: CircleEntity, running: RunningCircle | null = null): Circle {
    return Circle.restore({
      id: row.id,
      terms: CircleTerms.create({
        payout: Money.of(row.payoutAmount, row.currency),
        turns: row.turns,
        cadence: Cadence.parse(row.cadence),
        startsOn: LocalDate.parse(row.startsOn),
      }),
      memberships: (row.memberships ?? [])
        .filter(({ expelledAt }) => expelledAt === null)
        .map(({ userId, position, idempotencyKey, price, termsVersion }) => ({
          userId,
          position,
          idempotencyKey,
          ...(price && { price: fromStoredPrice(price) }),
          ...(termsVersion && { termsVersion }),
        })),
      running,
      originatedBy: row.originatedBy ?? null,
      visibility: parseCircleVisibility(row.visibility),
      // El `CHECK` de la migración garantiza que las tres estén o falten juntas; basta mirar una.
      frozenDelinquency:
        row.delinquencyGraceDays === null
          ? null
          : {
              graceDays: row.delinquencyGraceDays,
              lateFeeBps: row.delinquencyLateFeeBps!,
              refundPenaltyBps: row.delinquencyRefundPenaltyBps!,
            },
    });
  }
}
