/**
 * Catálogo de los parámetros de negocio (COPAYNI-133).
 *
 * Es la fuente de verdad del código sobre **qué** se puede cambiar desde el back-office y **qué
 * efecto** tiene cambiarlo. La clave es la misma que identifica la variable de entorno, para que
 * la trazabilidad entre lo desplegado y lo configurado sea directa (COPAYNI-132).
 *
 * El eje es el **grupo de retroactividad**, y no es una etiqueta informativa: decide si publicar
 * una versión alcanza a alguien que ya aceptó unas condiciones. La frontera la fijó el PO el
 * 2026-12-03: una junta que ya aporta no cambia de parámetros por nada; una que todavía no empezó
 * sí, aunque se reduzca.
 *
 * Lo que **no** está aquí, a propósito: OTP, passcode, base de datos, JWT, CORS, rate limits,
 * observabilidad, pasarelas, proveedores y secretos. Se quedan en el pipeline, como decidió
 * `docs/backoffice-plan.md`: no son reglas de negocio y abrirlos sería ampliar la superficie de
 * ataque sin ganar nada. Tampoco los 16 parámetros fijos en código: abrirlos es trabajo aparte.
 */

/**
 * Qué alcanza un cambio.
 *
 * - `frozen_on_accept`: el valor se copia al aceptar y se lee desde ahí —el precio del turno en
 *   `circle_memberships.price`, el cashback en `saving_subscriptions`, el beneficio en
 *   `referrals`—. Un cambio solo afecta a quien acepte después.
 * - `read_at_runtime`: lo relee el motor en cada corrida. Es el grupo peligroso, y por eso
 *   COPAYNI-130 congeló la política de mora en la junta antes de abrirlo.
 * - `entry_gate`: solo gobierna uniones y juntas nuevas. Nada en curso lo consulta.
 */
export const RETROACTIVITY_GROUPS = ['frozen_on_accept', 'read_at_runtime', 'entry_gate'] as const;
export type RetroactivityGroup = (typeof RETROACTIVITY_GROUPS)[number];

/** Cómo se interpreta el texto guardado en la versión. */
export const PARAMETER_TYPES = ['integer', 'decimal', 'boolean', 'string', 'list', 'map'] as const;
export type ParameterType = (typeof PARAMETER_TYPES)[number];

export interface ParameterDefinition {
  /** La misma clave que la variable de entorno. */
  readonly key: string;
  readonly group: RetroactivityGroup;
  readonly type: ParameterType;
  /** Para que el back-office sepa qué muestra: `bps`, `días`, unidades menores… */
  readonly unit?: string;
  /**
   * Si el back-office puede proponer un cambio. `false` no significa secreto: significa que
   * cambiarlo en caliente rompería algo que no es reversible publicando otra versión.
   */
  readonly editable: boolean;
  /** Por qué está en este grupo, o por qué no es editable. Se lee en la revisión, no en la UI. */
  readonly note?: string;
}

const frozen = (
  key: string,
  type: ParameterType,
  unit?: string,
  note?: string,
): ParameterDefinition => ({ key, group: 'frozen_on_accept', type, unit, editable: true, note });

const runtime = (
  key: string,
  type: ParameterType,
  unit?: string,
  note?: string,
): ParameterDefinition => ({ key, group: 'read_at_runtime', type, unit, editable: true, note });

const gate = (
  key: string,
  type: ParameterType,
  unit?: string,
  note?: string,
): ParameterDefinition => ({ key, group: 'entry_gate', type, unit, editable: true, note });

/**
 * Grupo A: se congela al aceptar. Son los diez que viajan a una columna y se leen desde ahí, así
 * que publicar una versión nueva no puede cambiarle la cuota a nadie que ya firmó.
 */
const FROZEN_ON_ACCEPT: readonly ParameterDefinition[] = [
  frozen('SLOT_FASTEST_SHARE_BPS', 'integer', 'bps', 'Reparto de tramos; va a price.type'),
  frozen(
    'SLOT_HIGHEST_SHARE_BPS',
    'integer',
    'bps',
    'Si baja a 0, una cuenta nueva no puede tomar ningún puesto',
  ),
  frozen('SLOT_MAX_FEE_BPS', 'integer', 'bps'),
  frozen('SLOT_MAX_DISCOUNT_BPS', 'integer', 'bps'),
  frozen('ADMIN_FEE_BPS', 'integer', 'bps'),
  frozen('ADMIN_FEE_MODE', 'string', undefined, 'added_to_installments | deducted_from_payout'),
  frozen('PAYOUT_RETENTION_COVERAGE_DAYS', 'integer', 'días', 'Entra en price.retention'),
  frozen('PAYOUT_RETENTION_MAX_POT_BPS', 'integer', 'bps'),
  frozen(
    'SAVING_CASHBACK_BPS',
    'map',
    'meses:bps',
    'Se copia a saving_subscriptions.cashback_amount',
  ),
  frozen(
    'REFERRAL_REWARD_AMOUNT',
    'integer',
    'unidades menores',
    'Se copia a referrals.reward_amount',
  ),
];

/**
 * Grupo B: lo relee el motor. Los cinco de morosidad ya se congelan en la junta al empezar a
 * aportar (COPAYNI-130), así que un cambio solo alcanza a juntas que arranquen después. Los otros
 * cinco **todavía no**: cambiarlos alcanza a lo que ya está en marcha, y eso hay que resolverlo
 * antes de abrirlos en el back-office.
 */
const READ_AT_RUNTIME: readonly ParameterDefinition[] = [
  runtime('DELINQUENCY_GRACE_DAYS', 'integer', 'días', 'Congelado en la junta (COPAYNI-130)'),
  runtime('DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'map', 'cadencia:días', 'Congelado (COPAYNI-130)'),
  runtime('LATE_FEE_BPS', 'integer', 'bps', 'Congelado en la junta (COPAYNI-130)'),
  runtime('LATE_FEE_BPS_BY_CADENCE', 'map', 'cadencia:bps', 'Congelado (COPAYNI-130)'),
  runtime('EXPULSION_REFUND_PENALTY_BPS', 'integer', 'bps', 'Congelado (COPAYNI-130)'),
  {
    key: 'GUARANTEE_FUND_FEE_SHARE_BPS',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'bps',
    editable: false,
    note: 'Sin congelar: cambia cuánto aporta al fondo una cuota ya devengada',
  },
  {
    key: 'CIRCLE_INSTALLMENT_DUE_DAY',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'día del mes',
    editable: false,
    note: 'Sin congelar: movería vencimientos ya comunicados y firmados',
  },
  {
    key: 'CIRCLE_START_APPROVAL_DAYS',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'días',
    editable: false,
    note: 'Sin congelar: cambiaría el plazo de una propuesta ya abierta',
  },
  {
    key: 'AGREEMENT_SIGNATURE_TTL_HOURS',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'horas',
    editable: false,
    note: 'Sin congelar: cambiaría el plazo de una firma ya pendiente',
  },
  {
    key: 'CIRCLE_TERMS_VERSION',
    group: 'read_at_runtime',
    type: 'string',
    editable: false,
    note: 'La versión de los términos se publica con el documento, no sola',
  },
];

/**
 * Grupo C: puerta de entrada. Solo gobierna lo que se une o se crea desde la vigencia, así que es
 * el grupo que el back-office puede abrir primero sin más prerrequisitos.
 */
const ENTRY_GATE: readonly ParameterDefinition[] = [
  gate('JOIN_PAYOUT_MIN', 'integer', 'unidades menores'),
  gate('JOIN_PAYOUT_MAX', 'integer', 'unidades menores'),
  gate('JOIN_PAYOUT_STEP', 'integer', 'unidades menores'),
  gate(
    'CIRCLE_DURATION_OPTIONS',
    'list',
    'turnos',
    'Toda duración ofrecida debe dejar un puesto tomable',
  ),
  gate('CIRCLE_TURNS_MIN', 'integer', 'turnos', 'Con MAX, sustituye a CIRCLE_DURATION_OPTIONS'),
  gate('CIRCLE_TURNS_MAX', 'integer', 'turnos'),
  gate(
    'CIRCLE_CADENCES_ENABLED',
    'list',
    undefined,
    'Cada cadencia habilitada necesita su plantilla aprobada',
  ),
  gate('CIRCLE_ASSIGNMENT_STRATEGY', 'string', undefined, 'fill_oldest | always_new'),
  gate('CIRCLE_START_OFFSET_MONTHS', 'integer', 'meses'),
  gate('RECOMMENDED_CIRCLES_LIMIT', 'integer', 'juntas'),
  gate('TRUST_FASTEST_MIN_COMPLETED_CIRCLES', 'integer', 'juntas'),
  gate('GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE', 'integer', 'cuotas'),
  gate('JOIN_IDENTITY_CHECK', 'string', undefined, 'assume_verified | assume_unverified | real'),
  gate('JOIN_MONTHLY_PAYIN_LIMIT', 'integer', 'unidades menores', '0 = sin límite'),
  gate('PAYIN_LIMIT_INCOME_SHARE_BPS', 'integer', 'bps'),
  gate('PAYOUT_METHODS', 'list'),
  gate('PAYOUT_METHODS_UNAVAILABLE', 'list'),
  gate('PAYOUT_METHODS_NO_CHARGE', 'list'),
  gate('SAVING_PLANS', 'map', 'plan:monto'),
  gate('SAVING_PROGRAM_MAX', 'integer', 'unidades menores'),
  gate('REFERRAL_MAX_REWARDED_INVITES', 'integer', 'invitaciones'),
  gate('REFERRAL_LINK_BASE_URL', 'string'),
  gate('NOTIFICATION_DUE_SOON_DAYS', 'integer', 'días'),
  gate('NOTIFICATION_DUE_SOON_DAYS_BY_CADENCE', 'map', 'cadencia:días'),
  gate('IDENTITY_CONSENT_VERSION', 'string'),
  gate('IDENTITY_MAX_REJECTED_ATTEMPTS', 'integer', 'intentos'),
  gate('IDENTITY_SESSION_TTL_HOURS', 'integer', 'horas'),
  gate('STAFF_APPROVAL_TTL_HOURS', 'integer', 'horas'),
  gate('SUPPORTED_CURRENCIES', 'list'),
  gate('EXCHANGE_RATES', 'map', 'moneda:tasa'),
  {
    key: 'DEFAULT_CURRENCY',
    group: 'entry_gate',
    type: 'string',
    editable: false,
    note: 'Cambiarla reinterpretaría todo importe guardado: no se publica, se migra',
  },
  {
    key: 'BUSINESS_TIME_ZONE',
    group: 'entry_gate',
    type: 'string',
    editable: false,
    note: 'Cambiarla movería toda fecha ya calculada: no se publica, se migra',
  },
];

/** El catálogo completo, en el orden en que se revisa: por grupo de retroactividad. */
export const PARAMETER_CATALOG: readonly ParameterDefinition[] = [
  ...FROZEN_ON_ACCEPT,
  ...READ_AT_RUNTIME,
  ...ENTRY_GATE,
];

/**
 * Quién propone y quién aprueba, por grupo de retroactividad (COPAYNI-141).
 *
 * Es la regla que declara la épica: «riesgo y finanzas proponen; `super_admin` aprueba los
 * parámetros de riesgo; operaciones consulta». No hay rol de riesgo en el proveedor de identidad,
 * así que lo cubre `finance`.
 *
 * De riesgo son los dos grupos que tocan dinero y condiciones firmadas; la puerta de entrada es
 * operativa y la puede cerrar finanzas. **Provisional hasta BO6**, como la del fondo de garantía.
 *
 * El rol es la primera reja, no la única: quien aprueba nunca puede ser quien propuso, y eso lo
 * impone el riel de `staff_approvals` en la base.
 */
export const PARAMETER_PROPOSERS = ['finance', 'super_admin'] as const;

export const PARAMETER_APPROVERS: Record<RetroactivityGroup, readonly string[]> = {
  frozen_on_accept: ['super_admin'],
  read_at_runtime: ['super_admin'],
  entry_gate: ['finance', 'super_admin'],
};

const BY_KEY = new Map(PARAMETER_CATALOG.map((definition) => [definition.key, definition]));

/** La definición de un parámetro, o `undefined` si no es un parámetro de negocio. */
export const parameterDefinition = (key: string): ParameterDefinition | undefined =>
  BY_KEY.get(key);

/** Si esa clave se puede resolver por el puerto de parámetros, en lugar de solo por el entorno. */
export const isBusinessParameter = (key: string): boolean => BY_KEY.has(key);
