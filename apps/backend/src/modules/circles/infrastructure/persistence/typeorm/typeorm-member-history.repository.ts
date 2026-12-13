import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type Repository } from 'typeorm';

import { LocalDate } from '../../../../../shared/domain/value-objects/local-date';
import { Period } from '../../../../../shared/domain/value-objects/period';
import { isUuid } from '../../../../../shared/infrastructure/persistence/postgres-errors';
import { type MemberHistoryPort } from '../../../application/ports/member-history.port';
import { Cadence } from '../../../domain/value-objects/cadence';
import { type InstallmentRecord } from '../../../domain/services/payment-streak';
import { CircleEntity } from './circle.entity';

/** MemberHistoryPort sobre PostgreSQL: los círculos terminados sin expulsión. */
@Injectable()
export class TypeOrmMemberHistory implements MemberHistoryPort {
  constructor(@InjectRepository(CircleEntity) private readonly circles: Repository<CircleEntity>) {}

  async completedCirclesOf(userId: string): Promise<number> {
    if (!isUuid(userId)) return 0;
    const [row] = await this.circles.query<{ total: number }[]>(
      `SELECT count(*)::int AS total
         FROM circle_memberships m JOIN circles c ON c.id = m.circle_id
        WHERE m.user_id = $1 AND m.expelled_at IS NULL AND c.cycle_state = 'finished'`,
      [userId],
    );
    return row?.total ?? 0;
  }

  async expulsionsOf(userId: string): Promise<number> {
    if (!isUuid(userId)) return 0;
    // Sin unir a `circles`: la expulsión cuenta esté la junta terminada o en curso, y da igual en
    // qué estado quedara. Lo que la puerta mide es que ocurrió (COPAYNI-163).
    const [row] = await this.circles.query<{ total: number }[]>(
      `SELECT count(*)::int AS total
         FROM circle_memberships m
        WHERE m.user_id = $1 AND m.expelled_at IS NOT NULL`,
      [userId],
    );
    return row?.total ?? 0;
  }

  /**
   * Las cuotas del usuario, expulsiones incluidas (COPAYNI-153).
   *
   * No filtra por `expelled_at` a propósito: el puerto lo explica, y es lo único que distingue
   * esta consulta de la que alimenta la racha de Home. No se une a `circle_memberships` porque no
   * hay nada que comprobar allí: las cuotas ya son del usuario. Sí se une a `circles`, por la
   * cadencia: es la que decide con qué gracia se juzga cada cuota.
   */
  async installmentsOf(userId: string, timeZone: string): Promise<InstallmentRecord[]> {
    if (!isUuid(userId)) return [];
    const rows = await this.circles.query<
      {
        period: string;
        due_on: string;
        status: string;
        paid_on: string | null;
        cadence: string;
      }[]
    >(
      `SELECT to_char(i.period, 'YYYY-MM') AS period, to_char(i.due_on, 'YYYY-MM-DD') AS due_on,
              i.status, to_char((i.paid_at AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS paid_on,
              c.cadence
         FROM circle_installments i JOIN circles c ON c.id = i.circle_id
        WHERE i.user_id = $1
        ORDER BY i.due_on DESC`,
      [userId, timeZone],
    );
    return rows.map((row) => ({
      period: Period.parse(row.period),
      dueOn: LocalDate.parse(row.due_on),
      status: row.status,
      paidOn: row.paid_on ? LocalDate.parse(row.paid_on) : null,
      // La cadencia decide la gracia con que se juzga esa cuota (COPAYNI-153).
      cadence: Cadence.parse(row.cadence).id,
    }));
  }
}
