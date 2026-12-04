import { Inject, Injectable } from '@nestjs/common';

import { CLOCK, type ClockPort } from '../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../shared/domain/value-objects/local-date';
import {
  canProposeParameter,
  PARAMETER_CATALOG,
  type ParameterDomain,
  type ParameterType,
  type RetroactivityGroup,
} from '../domain/catalog';
import { PARAMETER_ENVIRONMENT, type ParameterEnvironment } from './business-parameters.service';
import { PARAMETER_VERSIONS, type ParameterVersionsPort } from './ports';

/**
 * De dónde sale el valor vigente.
 *
 * `unset` no es un error de esta lectura: es un parámetro del catálogo que nadie configuró, y el
 * back-office tiene que poder mostrarlo como tal en lugar de romper la pantalla entera. Pedir su
 * valor por el puerto sí falla, y debe seguir fallando.
 */
export const PARAMETER_SOURCES = ['version', 'environment', 'unset'] as const;
export type ParameterSource = (typeof PARAMETER_SOURCES)[number];

export interface ParameterView {
  key: string;
  group: RetroactivityGroup;
  type: ParameterType;
  unit: string | null;
  domain: ParameterDomain;
  /**
   * Si **esta persona** puede proponer un cambio. Depende de sus roles (COPAYNI-141), no solo del
   * parámetro: el criterio pide que el cargo por mora se vea «marcado como no editable para él».
   */
  editable: boolean;
  /** Si el parámetro se puede cambiar en caliente, para cualquiera. */
  configurable: boolean;
  /** Por qué está en ese grupo, o por qué no es editable. */
  note: string | null;
  /** Texto canónico vigente hoy; `null` si nadie lo configuró. */
  value: string | null;
  source: ParameterSource;
  /** La versión que rige, cuando el valor viene de una. */
  version: {
    effectiveFrom: string;
    proposedBy: string;
    approvedBy: string;
    reason: string;
    publishedAt: string;
  } | null;
}

/**
 * Los parámetros de negocio vigentes, su grupo y de dónde sale cada valor (COPAYNI-134).
 *
 * Una sola consulta para todo el catálogo, no una por parámetro: el mapa de versiones vigentes se
 * pide una vez y se cruza en memoria con el catálogo, que es estático.
 *
 * Se devuelve el catálogo **completo**, incluidos los parámetros que nadie configuró y los que no
 * son editables. Esconderlos haría la pantalla más limpia y menos útil: lo que riesgo y finanzas
 * necesitan ver es exactamente qué gobierna el producto hoy y qué de eso pueden mover.
 */
@Injectable()
export class ListBusinessParametersUseCase {
  constructor(
    @Inject(PARAMETER_VERSIONS) private readonly versions: ParameterVersionsPort,
    @Inject(PARAMETER_ENVIRONMENT) private readonly environment: ParameterEnvironment,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(roles: readonly string[] = []): Promise<{ items: ParameterView[]; asOf: string }> {
    const today = LocalDate.fromDate(this.clock.now(), this.environment.timeZone);
    const effective = await this.versions.effectiveOn(today);
    const items = PARAMETER_CATALOG.map((definition): ParameterView => {
      const version = effective.get(definition.key);
      const fromEnvironment = this.environment.canonical(definition.key);
      const value = version?.value ?? fromEnvironment ?? null;
      const source: ParameterSource = version
        ? 'version'
        : fromEnvironment !== undefined
          ? 'environment'
          : 'unset';
      return {
        key: definition.key,
        group: definition.group,
        type: definition.type,
        domain: definition.domain,
        unit: definition.unit ?? null,
        editable: definition.editable && canProposeParameter(definition, roles),
        configurable: definition.editable,
        note: definition.note ?? null,
        value,
        source,
        version: version
          ? {
              effectiveFrom: version.effectiveFrom.toString(),
              proposedBy: version.proposedBy,
              approvedBy: version.approvedBy,
              reason: version.reason,
              publishedAt: version.publishedAt.toISOString(),
            }
          : null,
      };
    });
    return { items, asOf: today.toString() };
  }
}
