import {
  type CircleQueueBirth,
  type CircleQueueRepositoryPort,
  type QueueOutcome,
  type QueueReleaseReason,
  type StoredQueueEntry,
} from '@src/modules/circles/application/ports/circle-queue-repository.port';
import { IdempotencyKeyExistsError } from '@src/modules/circles/application/ports/circle-repository.port';
import { SlotTakenError } from '@src/modules/circles/domain/entities/circle';
import {
  AlreadyQueuedError,
  CircleQueue,
  type QueueEntry,
} from '@src/modules/circles/domain/entities/circle-queue';
import { type CircleBasket } from '@src/modules/circles/domain/value-objects/circle-basket';

import { type InMemoryCircleRepository } from './in-memory-circle.repository';

/** Cede el turno al event loop, como una consulta real: así se intercalan las solicitudes. */
const roundTrip = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface StoredRow {
  entry: QueueEntry;
  basket: CircleBasket;
  circleId: string | null;
  releaseReason: QueueReleaseReason | null;
}

const outcomeOf = (row: StoredRow): QueueOutcome =>
  row.circleId ? 'born' : row.releaseReason ? 'released' : 'waiting';

const isWaiting = (row: StoredRow): boolean => outcomeOf(row) === 'waiting';

/**
 * Doble de prueba con la semántica que exige el puerto (COPAYNI-157): los tres índices únicos de
 * PostgreSQL —turno de la cesta, persona que espera y (persona, clave)— y un nacimiento que o
 * escribe la junta entera y convierte todas las esperas, o no hace nada.
 *
 * Los dos primeros índices son **parciales**: solo cuentan lo que espera. Un doble que contara
 * también las esperas convertidas dejaría pasar pruebas sobre una cesta que, en la base de datos,
 * no podría volver a formarse nunca.
 *
 * El orden en que se comprueban reproduce el de creación de los índices, que es el que decide qué
 * error da PostgreSQL cuando se violan varios a la vez. Ningún caso de uso debería depender de
 * ese orden, y por eso el de apuntarse mira la clave en lugar del error.
 */
export class InMemoryCircleQueueRepository implements CircleQueueRepositoryPort {
  private readonly rows = new Map<string, StoredRow>();

  /** La junta que nace se escribe en el repositorio de juntas, como en la transacción real. */
  constructor(private readonly circles: InMemoryCircleRepository) {}

  async findByKey(userId: string, idempotencyKey: string): Promise<StoredQueueEntry | null> {
    await roundTrip();
    for (const row of this.rows.values()) {
      if (row.entry.userId === userId && row.entry.idempotencyKey === idempotencyKey) {
        return toStored(row);
      }
    }
    return null;
  }

  async waitingOf(userId: string): Promise<StoredQueueEntry | null> {
    await roundTrip();
    for (const row of this.rows.values()) {
      if (row.entry.userId === userId && isWaiting(row)) return toStored(row);
    }
    return null;
  }

  async queueOf(basket: CircleBasket): Promise<CircleQueue> {
    await roundTrip();
    const waiting = [...this.rows.values()]
      .filter((row) => isWaiting(row) && row.basket.equals(basket))
      .sort(
        (left, right) =>
          left.entry.enqueuedAt.getTime() - right.entry.enqueuedAt.getTime() ||
          left.entry.id.localeCompare(right.entry.id),
      );
    return CircleQueue.of(
      basket,
      waiting.map(({ entry }) => entry),
    );
  }

  async enqueue(basket: CircleBasket, entry: QueueEntry): Promise<void> {
    await roundTrip();
    // Sin await entre la comprobación y la inserción: es atómico, como una transacción.
    const rows = [...this.rows.values()];
    if (
      rows.some(
        (row) =>
          isWaiting(row) && row.basket.equals(basket) && row.entry.position === entry.position,
      )
    ) {
      throw new SlotTakenError();
    }
    if (rows.some((row) => isWaiting(row) && row.entry.userId === entry.userId)) {
      throw new AlreadyQueuedError();
    }
    if (
      rows.some(
        (row) =>
          row.entry.userId === entry.userId && row.entry.idempotencyKey === entry.idempotencyKey,
      )
    ) {
      throw new IdempotencyKeyExistsError();
    }
    this.rows.set(entry.id, { entry: { ...entry }, basket, circleId: null, releaseReason: null });
  }

  async release(entryId: string, reason: QueueReleaseReason): Promise<boolean> {
    await roundTrip();
    const row = this.rows.get(entryId);
    if (!row || !isWaiting(row)) return false;
    row.releaseReason = reason;
    return true;
  }

  async born({ basket, circle, entryIds }: CircleQueueBirth): Promise<boolean> {
    await roundTrip();
    const waiting = [...this.rows.values()].filter(
      (row) => isWaiting(row) && row.basket.equals(basket),
    );
    const ids = new Set(waiting.map(({ entry }) => entry.id));
    if (waiting.length !== entryIds.length || entryIds.some((id) => !ids.has(id))) return false;
    await this.circles.create(circle);
    for (const id of entryIds) {
      const row = this.rows.get(id)!;
      row.circleId = circle.id;
    }
    return true;
  }

  /** Para las pruebas: cuántas esperas hay guardadas, con cualquier desenlace. */
  get size(): number {
    return this.rows.size;
  }

  /** El desenlace de una espera, por su identificador. */
  outcomeOf(entryId: string): QueueOutcome | null {
    const row = this.rows.get(entryId);
    return row ? outcomeOf(row) : null;
  }

  /** El motivo por el que se liberó una espera, o `null`. */
  reasonOf(entryId: string): QueueReleaseReason | null {
    return this.rows.get(entryId)?.releaseReason ?? null;
  }
}

function toStored(row: StoredRow): StoredQueueEntry {
  return {
    ...row.entry,
    basket: row.basket,
    outcome: outcomeOf(row),
    circleId: row.circleId,
    releaseReason: row.releaseReason,
  };
}
