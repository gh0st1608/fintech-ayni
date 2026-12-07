import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';

import { Money } from '../../../../../shared/domain/value-objects/money';
import {
  isUuid,
  PG_UNIQUE_VIOLATION,
  violatedConstraint,
} from '../../../../../shared/infrastructure/persistence/postgres-errors';
import {
  type CircleQueueBirth,
  type CircleQueueRepositoryPort,
  type QueueReleaseReason,
  type StoredQueueEntry,
} from '../../../application/ports/circle-queue-repository.port';
import { IdempotencyKeyExistsError } from '../../../application/ports/circle-repository.port';
import { SlotTakenError } from '../../../domain/entities/circle';
import {
  AlreadyQueuedError,
  CircleQueue,
  type QueueEntry,
} from '../../../domain/entities/circle-queue';
import { Cadence } from '../../../domain/value-objects/cadence';
import { CircleBasket } from '../../../domain/value-objects/circle-basket';
import { CircleQueueEntryEntity } from './circle-queue-entry.entity';
import { insertCircle } from './insert-circle';

/** Cada índice único de circle_queue_entries corresponde a un error del puerto. */
const UNIQUE_CONSTRAINT_ERRORS: Record<string, () => Error> = {
  uq_circle_queue_entries_position: () => new SlotTakenError(),
  uq_circle_queue_entries_waiting_user: () => new AlreadyQueuedError(),
  uq_circle_queue_entries_user_idempotency_key: () => new IdempotencyKeyExistsError(),
};

/** Lo que define «sigue esperando»: ni convertida en membresía ni liberada. */
const WAITING = { circleId: IsNull(), releasedAt: IsNull() } as const;

/** CircleQueueRepositoryPort sobre PostgreSQL. Las entidades no salen de este adaptador. */
@Injectable()
export class TypeOrmCircleQueueRepository implements CircleQueueRepositoryPort {
  constructor(
    @InjectRepository(CircleQueueEntryEntity)
    private readonly entries: Repository<CircleQueueEntryEntity>,
  ) {}

  async findByKey(userId: string, idempotencyKey: string): Promise<StoredQueueEntry | null> {
    if (!isUuid(userId)) return null;
    const row = await this.entries.findOne({ where: { userId, idempotencyKey } });
    return row && toStored(row);
  }

  async waitingOf(userId: string): Promise<StoredQueueEntry | null> {
    if (!isUuid(userId)) return null;
    const row = await this.entries.findOne({ where: { userId, ...WAITING } });
    return row && toStored(row);
  }

  async queueOf(basket: CircleBasket): Promise<CircleQueue> {
    const rows = await this.entries.find({
      where: { ...basketOf(basket), ...WAITING },
      // Por orden de llegada, con el identificador de desempate: dos esperas pueden compartir el
      // instante, y entonces el orden tiene que seguir siendo el mismo en cada lectura.
      order: { enqueuedAt: 'ASC', id: 'ASC' },
    });
    return CircleQueue.of(basket, rows.map(toEntry));
  }

  async enqueue(basket: CircleBasket, entry: QueueEntry): Promise<void> {
    try {
      await this.entries.insert({
        ...basketOf(basket),
        id: entry.id,
        userId: entry.userId,
        position: entry.position,
        idempotencyKey: entry.idempotencyKey,
        termsVersion: entry.termsVersion,
        enqueuedAt: entry.enqueuedAt,
      });
    } catch (error) {
      const unique = violatedConstraint(error, PG_UNIQUE_VIOLATION);
      const mapped = unique === undefined ? undefined : UNIQUE_CONSTRAINT_ERRORS[unique];
      if (mapped) throw mapped();
      throw error;
    }
  }

  async release(entryId: string, reason: QueueReleaseReason): Promise<boolean> {
    if (!isUuid(entryId)) return false;
    // Solo lo que sigue esperando: una espera convertida en membresía no se libera, y liberar dos
    // veces la misma no es un error distinto de no encontrarla.
    const { affected } = await this.entries.update(
      { id: entryId, ...WAITING },
      { releasedAt: new Date(), releaseReason: reason },
    );
    return affected === 1;
  }

  /**
   * La junta y la conversión de sus esperas, en una sola transacción.
   *
   * Las esperas se bloquean antes de comprobarlas (`FOR UPDATE`) y la comprobación es de conjunto:
   * tienen que ser exactamente las que se leyeron. Así, si alguien salió de la cola o otra
   * solicitud la hizo nacer primero, esto no escribe nada y devuelve `false`.
   *
   * Que nadie pueda **apuntarse** mientras nace no lo da el bloqueo —una fila nueva no está
   * bloqueada— sino el índice único del turno: con la cola completa todos los turnos están
   * ocupados, así que cualquier inserción choca.
   */
  born({ basket, circle, entryIds }: CircleQueueBirth): Promise<boolean> {
    return this.entries.manager.transaction(async (manager) => {
      const locked = await manager.find(CircleQueueEntryEntity, {
        where: { ...basketOf(basket), ...WAITING },
        lock: { mode: 'pessimistic_write' },
      });
      const waiting = new Set(locked.map(({ id }) => id));
      if (locked.length !== entryIds.length || entryIds.some((id) => !waiting.has(id))) {
        return false;
      }
      await insertCircle(manager, circle);
      await manager.update(CircleQueueEntryEntity, [...entryIds], {
        circleId: circle.id,
        convertedAt: new Date(),
      });
      return true;
    });
  }
}

/** La cesta como columnas, para filtrar y para escribir: un solo sitio que las nombre. */
function basketOf(basket: CircleBasket): {
  payoutAmount: number;
  currency: string;
  turns: number;
  cadence: Cadence['id'];
} {
  return {
    payoutAmount: basket.payout.amount,
    currency: basket.currency,
    turns: basket.turns,
    cadence: basket.cadence.id,
  };
}

function toEntry(row: CircleQueueEntryEntity): QueueEntry {
  return {
    id: row.id,
    userId: row.userId,
    position: row.position,
    idempotencyKey: row.idempotencyKey,
    termsVersion: row.termsVersion,
    enqueuedAt: row.enqueuedAt,
  };
}

function toStored(row: CircleQueueEntryEntity): StoredQueueEntry {
  return {
    ...toEntry(row),
    basket: CircleBasket.of({
      payout: Money.of(row.payoutAmount, row.currency),
      turns: row.turns,
      cadence: Cadence.parse(row.cadence),
    }),
    outcome: row.circleId ? 'born' : row.releasedAt ? 'released' : 'waiting',
    circleId: row.circleId,
    releaseReason: row.releaseReason,
  };
}
