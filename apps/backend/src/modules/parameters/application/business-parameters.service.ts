import { Inject, Injectable } from '@nestjs/common';

import { CLOCK, type ClockPort } from '../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../shared/domain/value-objects/local-date';
import { DomainError, NotFoundError } from '../../../shared/errors/app-error';
import { type ParameterDefinition, parameterDefinition } from '../domain/catalog';
import {
  type BusinessParametersPort,
  PARAMETER_VERSIONS,
  type ParameterVersion,
  type ParameterVersionsPort,
} from './ports';

export const PARAMETER_ENVIRONMENT = Symbol('PARAMETER_ENVIRONMENT');

/**
 * Lo que la configuración validada dice de un parámetro, en texto canónico. Es el respaldo
 * mientras ese parámetro no tenga ninguna versión publicada.
 */
export interface ParameterEnvironment {
  /** El valor del entorno de esa clave, o `undefined` si no está puesta. */
  canonical(key: string): string | undefined;
  /** La zona de negocio: la vigencia se compara contra la fecha de negocio, no contra UTC. */
  readonly timeZone: string;
}

/** La clave no está en el catálogo: no es un parámetro de negocio resoluble por aquí. */
export class UnknownParameterError extends NotFoundError {
  constructor(key: string) {
    super(`${key} no es un parámetro de negocio`, 'UNKNOWN_BUSINESS_PARAMETER');
  }
}

/** El valor vigente no se puede interpretar con el tipo que declara el catálogo. */
export class ParameterTypeMismatchError extends DomainError {
  constructor(key: string, expected: string) {
    super('PARAMETER_TYPE_MISMATCH', `El parámetro ${key} no es de tipo ${expected}`, { key });
  }
}

/** El texto canónico como entero, comprobando contra el tipo que declara el catálogo. */
const asInteger = (key: string, definition: ParameterDefinition, value: string): number => {
  if (definition.type !== 'integer') throw new ParameterTypeMismatchError(key, 'integer');
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new ParameterTypeMismatchError(key, 'integer');
  return parsed;
};

/**
 * Resuelve el valor vigente de un parámetro de negocio (COPAYNI-133).
 *
 * **Caché de una sola entrada por fecha de negocio.** El motor de ciclo lee estos valores muchas
 * veces por corrida y recorre todas las juntas, así que una consulta por lectura multiplicaría el
 * tráfico por el número de juntas. Se cachea el mapa completo del catálogo, una consulta por
 * corrida, y se descarta cuando cambia la fecha de negocio o cuando se publica una versión. Es la
 * diferencia entre «no crece con el número de juntas» y crecer linealmente.
 *
 * Lo cacheado es la **promesa** y no el mapa, y esa distinción es la que de verdad cumple el
 * criterio. Quien consume esto resuelve paquetes enteros con `Promise.all` —la configuración del
 * ciclo son nueve claves—, y guardando el valor resuelto las nueve entran antes de que vuelva la
 * primera: ninguna encuentra nada cacheado y se pagan nueve consultas por una. Guardando la
 * promesa, la primera lectura abre la consulta y las otras ocho esperan esa misma.
 */
@Injectable()
export class BusinessParametersService implements BusinessParametersPort {
  private cached: { date: string; versions: Promise<Map<string, ParameterVersion>> } | null = null;

  constructor(
    @Inject(PARAMETER_VERSIONS) private readonly versions: ParameterVersionsPort,
    @Inject(PARAMETER_ENVIRONMENT) private readonly environment: ParameterEnvironment,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async valueOf(key: string): Promise<string> {
    return (await this.sourceOf(key)).value;
  }

  async integerOf(key: string): Promise<number> {
    const { definition, value } = await this.sourceOf(key);
    return asInteger(key, definition, value);
  }

  async optionalIntegerOf(key: string): Promise<number | undefined> {
    const definition = parameterDefinition(key);
    if (!definition) throw new UnknownParameterError(key);
    const version = (await this.effective()).get(key);
    const value = version?.value ?? this.environment.canonical(key);
    // Ausente es una respuesta, no un fallo: quien llama aquí es quien sabe que puede faltar.
    return value === undefined ? undefined : asInteger(key, definition, value);
  }

  async listOf(key: string): Promise<string[]> {
    const { definition, value } = await this.sourceOf(key);
    if (definition.type !== 'list' && definition.type !== 'map') {
      throw new ParameterTypeMismatchError(key, 'list');
    }
    return value === '' ? [] : value.split(',').map((entry) => entry.trim());
  }

  async sourceOf(key: string): Promise<{
    definition: ParameterDefinition;
    value: string;
    source: 'version' | 'environment';
    version?: ParameterVersion;
  }> {
    const definition = parameterDefinition(key);
    if (!definition) throw new UnknownParameterError(key);
    const version = (await this.effective()).get(key);
    if (version) return { definition, value: version.value, source: 'version', version };
    const fromEnvironment = this.environment.canonical(key);
    if (fromEnvironment === undefined) {
      // Ni versión ni entorno: el parámetro está en el catálogo y nadie lo configuró. Es un
      // defecto de configuración, no un caso de negocio, y callarlo devolvería un valor inventado.
      throw new UnknownParameterError(key);
    }
    return { definition, value: fromEnvironment, source: 'environment' };
  }

  invalidate(): void {
    this.cached = null;
  }

  private effective(): Promise<Map<string, ParameterVersion>> {
    const today = LocalDate.fromDate(this.clock.now(), this.environment.timeZone);
    const key = today.toString();
    if (this.cached?.date === key) return this.cached.versions;
    const entry = { date: key, versions: this.versions.effectiveOn(today) };
    this.cached = entry;
    // Una consulta que falla no se queda cacheada: si no, el primer fallo del día condenaría a
    // repetir ese error a toda lectura posterior, sin volver a preguntar nunca.
    entry.versions.catch(() => {
      if (this.cached === entry) this.cached = null;
    });
    return entry.versions;
  }
}
