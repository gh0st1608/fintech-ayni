import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { LocalDate } from '../../../shared/domain/value-objects/local-date';
import {
  type NewParameterVersion,
  type ParameterVersion,
  type ParameterVersionsPort,
} from '../application/ports';

interface VersionRow {
  parameter_key: string;
  value: string;
  effective_from: string;
  proposed_by: string;
  approved_by: string;
  reason: string;
  published_at: Date;
}

const toVersion = (row: VersionRow): ParameterVersion => ({
  parameterKey: row.parameter_key,
  value: row.value,
  effectiveFrom: LocalDate.parse(row.effective_from),
  proposedBy: row.proposed_by,
  approvedBy: row.approved_by,
  reason: row.reason,
  publishedAt: row.published_at,
});

const COLUMNS = `parameter_key, value, to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
                 proposed_by, approved_by, reason, published_at`;

/** Versiones de los parámetros de negocio sobre PostgreSQL (COPAYNI-132). */
@Injectable()
export class SqlParameterVersionsRepository implements ParameterVersionsPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * La vigente de **cada** parámetro en una sola consulta: `DISTINCT ON` con el orden del índice
   * `(parameter_key, effective_from DESC)`, así que recorre una entrada por parámetro y no el
   * historial completo. Es lo que hace que el motor de ciclo no multiplique consultas por junta.
   */
  async effectiveOn(date: LocalDate): Promise<Map<string, ParameterVersion>> {
    const rows = await this.dataSource.query<VersionRow[]>(
      `SELECT DISTINCT ON (parameter_key) ${COLUMNS}
         FROM business_parameter_versions
        WHERE effective_from <= $1::date
        ORDER BY parameter_key, effective_from DESC`,
      [date.toString()],
    );
    return new Map(rows.map((row) => [row.parameter_key, toVersion(row)]));
  }

  async historyOf(parameterKey: string): Promise<ParameterVersion[]> {
    const rows = await this.dataSource.query<VersionRow[]>(
      `SELECT ${COLUMNS} FROM business_parameter_versions
        WHERE parameter_key = $1 ORDER BY effective_from DESC, published_at DESC`,
      [parameterKey],
    );
    return rows.map(toVersion);
  }

  /**
   * Publica. Las reglas duras —no regir antes de publicarse, no dos vigencias el mismo día, no
   * aprobarse a sí mismo, motivo no vacío— las impone la base, no esta función: así valen también
   * para cualquier otra vía de escritura.
   */
  async publish(version: NewParameterVersion): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO business_parameter_versions
         (id, parameter_key, value, effective_from, proposed_by, approved_by, reason)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7)`,
      [
        randomUUID(),
        version.parameterKey,
        version.value,
        version.effectiveFrom.toString(),
        version.proposedBy,
        version.approvedBy,
        version.reason,
      ],
    );
  }
}
