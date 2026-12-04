import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { type ParameterImpactPort } from '../application/impact.port';

/** Las tres cifras de la vista previa del impacto (COPAYNI-136), contra PostgreSQL. */
@Injectable()
export class SqlParameterImpact implements ParameterImpactPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private async count(sql: string): Promise<number> {
    const [row] = await this.dataSource.query<{ total: number }[]>(sql);
    return row?.total ?? 0;
  }

  /** El `CHECK` de COPAYNI-130 garantiza que los tres estén o falten juntos: basta mirar uno. */
  runningCirclesWithoutFrozenPolicy(): Promise<number> {
    return this.count(
      `SELECT count(*)::int AS total FROM circles
        WHERE cycle_state IN ('contributing', 'paused') AND delinquency_grace_days IS NULL`,
    );
  }

  runningCircles(): Promise<number> {
    return this.count(
      `SELECT count(*)::int AS total FROM circles
        WHERE cycle_state IN ('contributing', 'paused')`,
    );
  }

  membershipsWithoutFrozenPrice(): Promise<number> {
    return this.count(
      `SELECT count(*)::int AS total FROM circle_memberships
        WHERE price IS NULL OR jsonb_typeof(price) <> 'object'`,
    );
  }
}
