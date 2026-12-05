import { type LocalDate } from '../../../shared/domain/value-objects/local-date';
import { type ParameterDefinition } from '../domain/catalog';

export const PARAMETER_VERSIONS = Symbol('PARAMETER_VERSIONS');
export const BUSINESS_PARAMETERS = Symbol('BUSINESS_PARAMETERS');

/** Una versión publicada: el valor canónico y desde cuándo rige. */
export interface ParameterVersion {
  readonly parameterKey: string;
  /** Texto canónico, como una variable de entorno; lo interpreta el tipo del catálogo. */
  readonly value: string;
  readonly effectiveFrom: LocalDate;
  readonly proposedBy: string;
  readonly approvedBy: string;
  readonly reason: string;
  readonly publishedAt: Date;
}

/** Lo que hay que saber para publicar. `effectiveFrom` no puede ser anterior a hoy. */
export interface NewParameterVersion {
  readonly parameterKey: string;
  readonly value: string;
  readonly effectiveFrom: LocalDate;
  readonly proposedBy: string;
  readonly approvedBy: string;
  readonly reason: string;
}

export interface ParameterVersionsPort {
  /**
   * La versión vigente de cada parámetro en esa fecha: la de mayor `effective_from` que no sea
   * posterior. Una sola consulta para todo el catálogo, porque el motor de ciclo la pide una vez
   * por corrida y no una vez por junta.
   */
  effectiveOn(date: LocalDate): Promise<Map<string, ParameterVersion>>;
  /** Todas las versiones de un parámetro, de la más reciente a la más antigua. */
  historyOf(parameterKey: string): Promise<ParameterVersion[]>;
  publish(version: NewParameterVersion): Promise<void>;
}

/**
 * Lectura de un parámetro de negocio (COPAYNI-133): el valor vigente, o el del entorno si ese
 * parámetro no tiene ninguna versión publicada.
 *
 * El respaldo al entorno no es una concesión: es lo que permite desplegar el catálogo sin encender
 * nada. Con el catálogo sembrado y sin versiones, cada lectura devuelve exactamente lo de hoy, así
 * que el riesgo de regresión se acota a un cambio de forma y la validación de entorno sigue siendo
 * la fuente de verdad del arranque.
 */
export interface BusinessParametersPort {
  /** El texto canónico vigente hoy. Lanza si la clave no está en el catálogo. */
  valueOf(key: string): Promise<string>;
  /** El entero vigente hoy. Lanza si el parámetro no es de tipo entero. */
  integerOf(key: string): Promise<number>;
  /**
   * El entero vigente, o `undefined` si ese parámetro no está ni publicado ni configurado.
   *
   * Es para las claves que el catálogo admite **ausentes**, y hoy son dos: `CIRCLE_TURNS_MIN` y
   * `CIRCLE_TURNS_MAX`, opcionales porque, si se ponen, sustituyen a `CIRCLE_DURATION_OPTIONS`
   * (COPAYNI-125). `integerOf` sigue lanzando con una clave ausente, que es lo correcto para la
   * que debería estar: devolver un valor inventado escondería un defecto de configuración.
   */
  optionalIntegerOf(key: string): Promise<number | undefined>;
  /**
   * La lista o el mapa vigentes hoy, ya partidos por coma. El texto canónico de una lista es el
   * mismo formato que la variable de entorno (`semanal:3,mensual:5`), así que quien la consume
   * puede seguir usando los mismos parsers que usaba con la configuración. Una lista vacía es una
   * lista vacía, no `['']`.
   */
  listOf(key: string): Promise<string[]>;
  /** De dónde salió el valor vigente, para el back-office y para diagnosticar. */
  sourceOf(key: string): Promise<{
    readonly definition: ParameterDefinition;
    readonly value: string;
    readonly source: 'version' | 'environment';
    readonly version?: ParameterVersion;
  }>;
  /** Olvida lo cacheado: lo llama la publicación de una versión. */
  invalidate(): void;
}
