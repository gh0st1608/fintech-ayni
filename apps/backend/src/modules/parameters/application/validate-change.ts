import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { assertBusinessInvariants, EnvironmentVariables } from '../../../config/env.validation';
import { SlotPricingRules } from '../../circles/domain/value-objects/slot-pricing-rules';
import { PARAMETER_CATALOG, parameterDefinition } from '../domain/catalog';

/**
 * Un invariante incumplido. Nombra la regla y las claves en conflicto, nunca un mensaje genérico:
 * quien propone el cambio tiene que poder corregirlo sin preguntar (COPAYNI-135).
 */
export interface InvariantViolation {
  /** Qué regla se incumple, legible. */
  readonly invariant: string;
  /** Las claves cuyos valores entran en conflicto. Una sola si es un rango propio. */
  readonly keys: readonly string[];
}

/** El piso de la penalidad de devolución que fijó el PO (R20): fijo en código, no configurable. */
export const REFUND_PENALTY_FLOOR_BPS = 500;

/**
 * Valida un cambio de parámetro contra los invariantes del dominio (COPAYNI-135).
 *
 * Vive en `application` y no en `domain` a propósito: depende de la validación de entorno, que es
 * capa de configuración. Ponerlo en el dominio obligaría a copiar las reglas allí, que es
 * exactamente lo que este diseño evita.
 *
 * **Reutiliza los invariantes de la validación de entorno en lugar de reescribirlos.** Esa
 * validación es la que hoy impide arrancar con una configuración imposible, y al mover la
 * configuración al back-office se perdía la reja porque el valor entra con la aplicación en
 * marcha. Reconstruirla copiando las reglas habría creado dos listas que se contradicen en cuanto
 * una cambie; en su lugar se evalúan **las mismas**:
 *
 * 1. Los rangos propios son los decoradores de `EnvironmentVariables`, evaluados sobre el conjunto
 *    candidato y filtrando los errores de las claves que no son del catálogo.
 * 2. Los que cruzan parámetros son `assertBusinessInvariants`, el mismo que corre al arrancar.
 * 3. Las proporciones de turnos las valida `SlotPricingRules`, que es quien las usa.
 * 4. Los pisos de negocio que no están en ninguno de los tres se comprueban aquí, y son los
 *    únicos que esta función declara por su cuenta.
 *
 * Se evalúa **el conjunto completo que quedaría vigente**, no el valor aislado: un número puede
 * estar en su rango y aun así ser imposible junto a los demás.
 */
export function validateParameterChange(props: {
  /** Texto canónico vigente de cada clave del catálogo. */
  readonly current: ReadonlyMap<string, string>;
  readonly key: string;
  readonly value: string;
}): InvariantViolation[] {
  const definition = parameterDefinition(props.key);
  if (!definition) {
    return [{ invariant: `${props.key} no es un parámetro de negocio`, keys: [props.key] }];
  }
  if (!definition.editable) {
    return [
      {
        invariant: `${props.key} no se puede cambiar en caliente${
          definition.note ? `: ${definition.note.toLowerCase()}` : ''
        }`,
        keys: [props.key],
      },
    ];
  }

  const candidate: Record<string, unknown> = {};
  for (const entry of PARAMETER_CATALOG) {
    const value = entry.key === props.key ? props.value : props.current.get(entry.key);
    if (value !== undefined) candidate[entry.key] = value;
  }

  return [
    ...ranges(candidate),
    ...crossParameter(candidate),
    ...slotShares(candidate),
    ...businessFloors(candidate),
  ];
}

/**
 * Los rangos que declara `EnvironmentVariables`. El candidato no trae las claves que no son de
 * negocio —base de datos, JWT, OTP—, así que sus errores se descartan: aquí no se valida el
 * despliegue, se valida un cambio.
 */
function ranges(candidate: Record<string, unknown>): InvariantViolation[] {
  const catalogKeys = new Set(PARAMETER_CATALOG.map(({ key }) => key));
  const instance = plainToInstance(EnvironmentVariables, candidate, {
    enableImplicitConversion: true,
  });
  return validateSync(instance, { skipMissingProperties: true })
    .filter(({ property }) => catalogKeys.has(property))
    .map(({ property, constraints }) => ({
      // El mensaje del decorador ya nombra el rango; es el mismo que vería quien despliega.
      invariant: Object.values(constraints ?? {})[0] ?? `${property} está fuera de su rango`,
      keys: [property],
    }));
}

/** Los que cruzan parámetros: cobertura por cadencia, rango de turnos, avisos y plantillas. */
function crossParameter(candidate: Record<string, unknown>): InvariantViolation[] {
  const instance = plainToInstance(EnvironmentVariables, candidate, {
    enableImplicitConversion: true,
  });
  try {
    assertBusinessInvariants(instance);
    return [];
  } catch (error) {
    return parseProblems(error);
  }
}

/**
 * Las proporciones de turnos, validadas por quien las usa.
 *
 * Cubre el caso que pide el criterio 2: que la parte rápida y la de retorno no sumen más del
 * 100 %. No se reescribe la aritmética aquí porque `SlotPricingRules` es la que decide qué es una
 * regla de precio válida, y una copia se desincronizaría.
 */
function slotShares(candidate: Record<string, unknown>): InvariantViolation[] {
  const number = (key: string): number | undefined => {
    const raw = candidate[key];
    return raw === undefined ? undefined : Number(raw);
  };
  const fastestShareBps = number('SLOT_FASTEST_SHARE_BPS');
  const highestShareBps = number('SLOT_HIGHEST_SHARE_BPS');
  const maxFeeBps = number('SLOT_MAX_FEE_BPS');
  const maxDiscountBps = number('SLOT_MAX_DISCOUNT_BPS');
  const adminFeeBps = number('ADMIN_FEE_BPS');
  const adminFeeMode = candidate['ADMIN_FEE_MODE'];
  // Sin el juego completo no hay nada que cruzar: eso lo cubren los rangos propios.
  if (
    fastestShareBps === undefined ||
    highestShareBps === undefined ||
    maxFeeBps === undefined ||
    maxDiscountBps === undefined ||
    adminFeeBps === undefined ||
    (adminFeeMode !== 'added_to_installments' && adminFeeMode !== 'deducted_from_payout')
  ) {
    return [];
  }
  const keys = [
    'SLOT_FASTEST_SHARE_BPS',
    'SLOT_HIGHEST_SHARE_BPS',
    'SLOT_MAX_FEE_BPS',
    'SLOT_MAX_DISCOUNT_BPS',
  ];
  try {
    SlotPricingRules.create({
      fastestShareBps,
      highestShareBps,
      maxFeeBps,
      maxDiscountBps,
      adminFeeBps,
      adminFeeMode,
      ...(candidate['PAYOUT_RETENTION_COVERAGE_DAYS'] !== undefined && {
        retentionCoverageDays: Number(candidate['PAYOUT_RETENTION_COVERAGE_DAYS']),
      }),
      ...(candidate['PAYOUT_RETENTION_MAX_POT_BPS'] !== undefined && {
        retentionMaxPotBps: Number(candidate['PAYOUT_RETENTION_MAX_POT_BPS']),
      }),
    });
    return [];
  } catch (error) {
    return [
      {
        invariant: error instanceof Error ? error.message : 'Las reglas de precio no son válidas',
        keys,
      },
    ];
  }
}

/**
 * Los pisos y topes de negocio que no viven en ningún otro sitio. Son los únicos invariantes que
 * este módulo declara por su cuenta, y están aquí porque los fijó el PO, no el código.
 *
 * **El tope del cargo por mora no está:** la épica lo declara pero su valor depende de la revisión
 * legal (L1, COPAYNI-119). Poner una cifra inventada sería crear una regla de negocio que nadie
 * decidió, y sería peor que no tenerla: bloquearía cambios legítimos citando un límite falso. El
 * invariante queda declarado en el ticket y sin implementar hasta que Legal responda.
 */
function businessFloors(candidate: Record<string, unknown>): InvariantViolation[] {
  const penalty = candidate['EXPULSION_REFUND_PENALTY_BPS'];
  if (penalty === undefined) return [];
  if (Number(penalty) < REFUND_PENALTY_FLOOR_BPS) {
    return [
      {
        invariant:
          `EXPULSION_REFUND_PENALTY_BPS no baja de ${REFUND_PENALTY_FLOOR_BPS} bps, el piso que` +
          ' fijó el PO (R20); lo configurable es el valor por encima del piso',
        keys: ['EXPULSION_REFUND_PENALTY_BPS'],
      },
    ];
  }
  return [];
}

/** `Configuración inválida:` y una línea `- CLAVE: motivo` por problema. */
function parseProblems(error: unknown): InvariantViolation[] {
  const message = error instanceof Error ? error.message : String(error);
  const lines = message
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '));
  if (lines.length === 0) return [{ invariant: message, keys: [] }];
  return lines.map((line) => {
    const body = line.slice(2);
    const separator = body.indexOf(':');
    if (separator < 0) return { invariant: body, keys: [] };
    const head = body.slice(0, separator);
    return {
      invariant: body,
      // El encabezado puede nombrar más de una clave: «CIRCLE_TURNS_MIN y CIRCLE_TURNS_MAX».
      keys: head.split(/\s+y\s+|,\s*/).filter((key) => /^[A-Z][A-Z0-9_]*$/.test(key)),
    };
  });
}
