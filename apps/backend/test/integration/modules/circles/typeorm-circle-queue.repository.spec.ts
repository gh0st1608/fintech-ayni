import { randomUUID } from 'node:crypto';

import { type DataSource } from 'typeorm';

import { IdempotencyKeyExistsError } from '@src/modules/circles/application/ports/circle-repository.port';
import { Circle, SlotTakenError } from '@src/modules/circles/domain/entities/circle';
import {
  AlreadyQueuedError,
  type QueueEntry,
} from '@src/modules/circles/domain/entities/circle-queue';
import { priceOf } from '@src/modules/circles/domain/services/slot-pricing';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { CircleBasket } from '@src/modules/circles/domain/value-objects/circle-basket';
import { CircleMembershipEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-membership.entity';
import { CircleQueueEntryEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle-queue-entry.entity';
import { CircleEntity } from '@src/modules/circles/infrastructure/persistence/typeorm/circle.entity';
import { TypeOrmCircleQueueRepository } from '@src/modules/circles/infrastructure/persistence/typeorm/typeorm-circle-queue.repository';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';
import { Money } from '@src/shared/domain/value-objects/money';
import { TEST_PRICING, TEST_TERMS_VERSION } from '@test/support/join-circle.fixture';
import { insertTestUser, openTestDatabase } from '@test/support/test-database';

/**
 * Una cesta que no usa ningún otro archivo: 5.550.000 en 6 turnos.
 *
 * La suite corre los archivos en paralelo contra la misma base, y las tres barreras de esta tabla
 * son índices **únicos por cesta**: una espera sembrada aquí en una cesta corriente haría fallar a
 * otro archivo según el orden en que tocara correr.
 */
const TURNS = 6;
const BASKET = CircleBasket.of({
  payout: Money.of(5_550_000, 'PEN'),
  turns: TURNS,
  cadence: Cadence.monthly,
});

/**
 * El adaptador de la cola contra PostgreSQL real (COPAYNI-157).
 *
 * Lo que solo se puede comprobar aquí: que los tres índices únicos son la barrera de las carreras,
 * que son **parciales** —liberar una espera devuelve su turno a la cesta— y que el nacimiento es
 * atómico: o la junta se escribe con sus membresías y las esperas quedan convertidas, o no pasa
 * nada. Un doble que fallara en cualquiera de las tres dejaría pasar pruebas de unidad verdes
 * contra una base que rechaza la escritura.
 */
describe('TypeOrmCircleQueueRepository (COPAYNI-157)', () => {
  let dataSource: DataSource;
  let repository: TypeOrmCircleQueueRepository;

  beforeAll(async () => {
    dataSource = await openTestDatabase([
      CircleEntity,
      CircleMembershipEntity,
      CircleQueueEntryEntity,
    ]);
    repository = new TypeOrmCircleQueueRepository(dataSource.getRepository(CircleQueueEntryEntity));
  });

  afterAll(() => dataSource.destroy());

  beforeEach(async () => {
    // Solo la cesta de este archivo: los índices son por cesta, así que basta con dejarla vacía.
    await dataSource
      .getRepository(CircleQueueEntryEntity)
      .delete({ payoutAmount: BASKET.payout.amount, turns: TURNS });
  });

  const entryFor = async (position: number, enqueuedAt = new Date()): Promise<QueueEntry> => ({
    id: randomUUID(),
    userId: await insertTestUser(dataSource),
    position,
    idempotencyKey: randomUUID(),
    termsVersion: TEST_TERMS_VERSION,
    enqueuedAt,
  });

  /** Una cola completa, con una persona por turno. */
  const fillBasket = async (): Promise<QueueEntry[]> => {
    const entries: QueueEntry[] = [];
    for (let position = 1; position <= TURNS; position += 1) {
      const entry = await entryFor(position, new Date(Date.UTC(2026, 9, position, 12)));
      await repository.enqueue(BASKET, entry);
      entries.push(entry);
    }
    return entries;
  };

  /** La junta que nacería de esa cola, con el precio congelado de cada turno. */
  const circleFor = (entries: readonly QueueEntry[]): Circle => {
    const terms = BASKET.termsStarting(LocalDate.parse('2026-12-01'));
    const circle = Circle.open({ id: randomUUID(), terms, originatedBy: entries[0]!.userId });
    for (const entry of entries) {
      circle.join({
        userId: entry.userId,
        position: entry.position,
        idempotencyKey: entry.idempotencyKey,
        price: priceOf(TEST_PRICING.quote(terms, entry.position)),
        termsVersion: entry.termsVersion,
      });
    }
    return circle;
  };

  it('un turno de la cesta lo espera una sola persona', async () => {
    await repository.enqueue(BASKET, await entryFor(3));

    await expect(repository.enqueue(BASKET, await entryFor(3))).rejects.toThrow(SlotTakenError);
  });

  it('una persona espera en una sola cola', async () => {
    const entry = await entryFor(2);
    await repository.enqueue(BASKET, entry);

    // Otra cesta, la misma persona: el índice de quien espera no es por cesta.
    const otra = CircleBasket.of({
      payout: Money.of(5_550_000, 'PEN'),
      turns: 10,
      cadence: Cadence.monthly,
    });
    await expect(
      repository.enqueue(otra, { ...entry, id: randomUUID(), idempotencyKey: randomUUID() }),
    ).rejects.toThrow(AlreadyQueuedError);
  });

  it('la clave de idempotencia es única por persona, también después de salir', async () => {
    const entry = await entryFor(4);
    await repository.enqueue(BASKET, entry);
    await repository.release(entry.id, 'left');

    // El índice de la clave **no** es parcial, a propósito: un reintento tiene que encontrar su
    // espera original en lugar de crear otra.
    await expect(
      repository.enqueue(BASKET, { ...entry, id: randomUUID(), position: 5 }),
    ).rejects.toThrow(IdempotencyKeyExistsError);
    expect(await repository.findByKey(entry.userId, entry.idempotencyKey)).toMatchObject({
      outcome: 'released',
      releaseReason: 'left',
    });
  });

  it('salir devuelve el turno a la cesta', async () => {
    const entry = await entryFor(3);
    await repository.enqueue(BASKET, entry);

    expect(await repository.release(entry.id, 'left')).toBe(true);
    // Liberar dos veces no es un error distinto de no encontrarla.
    expect(await repository.release(entry.id, 'left')).toBe(false);
    expect((await repository.queueOf(BASKET)).availablePositions()).toContain(3);
    await expect(repository.enqueue(BASKET, await entryFor(3))).resolves.toBeUndefined();
  });

  it('la cola se lee por orden de llegada', async () => {
    const tarde = await entryFor(1, new Date(Date.UTC(2026, 9, 20, 12)));
    const temprano = await entryFor(2, new Date(Date.UTC(2026, 9, 1, 12)));
    await repository.enqueue(BASKET, tarde);
    await repository.enqueue(BASKET, temprano);

    const queue = await repository.queueOf(BASKET);

    // Quien abrió la cesta es el primero de la cola, y es a quien se registra como originadora.
    expect(queue.entries.map(({ position }) => position)).toEqual([2, 1]);
    expect(queue.missing).toBe(TURNS - 2);
  });

  it('el nacimiento escribe la junta y convierte todas las esperas', async () => {
    const entries = await fillBasket();
    const circle = circleFor(entries);

    expect(
      await repository.born({ basket: BASKET, circle, entryIds: entries.map(({ id }) => id) }),
    ).toBe(true);

    const [row] = await dataSource.query<{ count: string }[]>(
      'SELECT count(*) AS count FROM circle_memberships WHERE circle_id = $1',
      [circle.id],
    );
    expect(row?.count).toBe(String(TURNS));
    for (const entry of entries) {
      expect(await repository.findByKey(entry.userId, entry.idempotencyKey)).toMatchObject({
        outcome: 'born',
        circleId: circle.id,
      });
    }
    // Y la cesta queda libre: las esperas convertidas no cuentan en los índices parciales.
    expect((await repository.queueOf(BASKET)).missing).toBe(TURNS);
    await expect(repository.enqueue(BASKET, await entryFor(1))).resolves.toBeUndefined();
  });

  it('si la cola cambió entre la lectura y la escritura, no nace nada', async () => {
    const entries = await fillBasket();
    const circle = circleFor(entries);
    // Alguien sale justo antes: la junta ya no puede nacer completa.
    await repository.release(entries[2]!.id, 'left');

    expect(
      await repository.born({ basket: BASKET, circle, entryIds: entries.map(({ id }) => id) }),
    ).toBe(false);

    const [row] = await dataSource.query<{ count: string }[]>(
      'SELECT count(*) AS count FROM circles WHERE id = $1',
      [circle.id],
    );
    expect(row?.count).toBe('0');
    // Y las demás esperas siguen esperando, con el turno liberado disponible.
    expect((await repository.queueOf(BASKET)).availablePositions()).toEqual([3]);
  });
});
