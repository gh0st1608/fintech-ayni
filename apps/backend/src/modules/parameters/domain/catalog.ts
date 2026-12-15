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
 * Son **64**: 10 que se congelan al aceptar, 10 que relee el motor y 44 de puerta de entrada.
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

/**
 * De qué habla el parámetro, que es un eje **distinto** de la retroactividad (COPAYNI-141).
 *
 * La retroactividad dice a quién alcanza un cambio; el dominio dice de qué trata. No se solapan:
 * `ADMIN_FEE_BPS` es de precio y se congela al aceptar, `LATE_FEE_BPS` es de riesgo y se relee en
 * ejecución, y un parámetro de identidad y uno de catálogo son los dos puerta de entrada. Hacen
 * falta los dos porque responden preguntas distintas: uno el impacto, el otro el permiso.
 *
 * `operational` no estaba en el ticket y hubo que añadirlo: hay parámetros de negocio que no son
 * ninguno de los cuatro —la zona horaria, el plazo de aprobación del personal— y meterlos a
 * martillazos en «catálogo comercial» habría dado permiso sobre ellos a quien gestiona la oferta.
 */
export const PARAMETER_DOMAINS = [
  'risk',
  'pricing',
  'commercial',
  'identity',
  'operational',
] as const;
export type ParameterDomain = (typeof PARAMETER_DOMAINS)[number];

export interface ParameterDefinition {
  /** La misma clave que la variable de entorno. */
  readonly key: string;
  readonly group: RetroactivityGroup;
  readonly domain: ParameterDomain;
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

const of =
  (group: RetroactivityGroup) =>
  (
    key: string,
    domain: ParameterDomain,
    type: ParameterType,
    unit?: string,
    note?: string,
  ): ParameterDefinition => ({ key, group, domain, type, unit, editable: true, note });

const frozen = of('frozen_on_accept');
const runtime = of('read_at_runtime');
const gate = of('entry_gate');

/**
 * Grupo A: se congela al aceptar. Son los diez que viajan a una columna y se leen desde ahí, así
 * que publicar una versión nueva no puede cambiarle la cuota a nadie que ya firmó.
 */
const FROZEN_ON_ACCEPT: readonly ParameterDefinition[] = [
  frozen(
    'SLOT_FASTEST_SHARE_BPS',
    'pricing',
    'integer',
    'bps',
    'Reparto de tramos; va a price.type',
  ),
  frozen(
    'SLOT_HIGHEST_SHARE_BPS',
    'pricing',
    'integer',
    'bps',
    'Si baja a 0, una cuenta nueva no puede tomar ningún puesto',
  ),
  frozen('SLOT_MAX_FEE_BPS', 'pricing', 'integer', 'bps'),
  frozen('SLOT_MAX_DISCOUNT_BPS', 'pricing', 'integer', 'bps'),
  frozen('ADMIN_FEE_BPS', 'pricing', 'integer', 'bps'),
  frozen(
    'ADMIN_FEE_MODE',
    'pricing',
    'string',
    undefined,
    'added_to_installments | deducted_from_payout',
  ),
  frozen('PAYOUT_RETENTION_COVERAGE_DAYS', 'risk', 'integer', 'días', 'Entra en price.retention'),
  frozen('PAYOUT_RETENTION_MAX_POT_BPS', 'risk', 'integer', 'bps'),
  frozen(
    'SAVING_CASHBACK_BPS',
    'commercial',
    'map',
    'meses:bps',
    'Se copia a saving_subscriptions.cashback_amount',
  ),
  frozen(
    'REFERRAL_REWARD_AMOUNT',
    'commercial',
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
  runtime(
    'DELINQUENCY_GRACE_DAYS',
    'risk',
    'integer',
    'días',
    'Congelado en la junta (COPAYNI-130)',
  ),
  runtime(
    'DELINQUENCY_GRACE_DAYS_BY_CADENCE',
    'risk',
    'map',
    'cadencia:días',
    'Congelado (COPAYNI-130)',
  ),
  runtime('LATE_FEE_BPS', 'risk', 'integer', 'bps', 'Congelado en la junta (COPAYNI-130)'),
  runtime('LATE_FEE_BPS_BY_CADENCE', 'risk', 'map', 'cadencia:bps', 'Congelado (COPAYNI-130)'),
  runtime('EXPULSION_REFUND_PENALTY_BPS', 'risk', 'integer', 'bps', 'Congelado (COPAYNI-130)'),
  {
    key: 'GUARANTEE_FUND_FEE_SHARE_BPS',
    domain: 'risk',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'bps',
    editable: false,
    note: 'Sin congelar: cambia cuánto aporta al fondo una cuota ya devengada',
  },
  {
    key: 'CIRCLE_INSTALLMENT_DUE_DAY',
    domain: 'operational',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'día del mes',
    editable: false,
    note: 'Sin congelar: movería vencimientos ya comunicados y firmados',
  },
  {
    key: 'CIRCLE_START_APPROVAL_DAYS',
    domain: 'operational',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'días',
    editable: false,
    note: 'Sin congelar: cambiaría el plazo de una propuesta ya abierta',
  },
  {
    key: 'AGREEMENT_SIGNATURE_TTL_HOURS',
    domain: 'operational',
    group: 'read_at_runtime',
    type: 'integer',
    unit: 'horas',
    editable: false,
    note: 'Sin congelar: cambiaría el plazo de una firma ya pendiente',
  },
  {
    key: 'CIRCLE_TERMS_VERSION',
    domain: 'operational',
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
  gate('JOIN_PAYOUT_MIN', 'commercial', 'integer', 'unidades menores'),
  gate('JOIN_PAYOUT_MAX', 'commercial', 'integer', 'unidades menores'),
  gate('JOIN_PAYOUT_STEP', 'commercial', 'integer', 'unidades menores'),
  gate(
    'CIRCLE_DURATION_OPTIONS',
    'commercial',
    'list',
    'turnos',
    'Toda duración ofrecida debe dejar un puesto tomable',
  ),
  gate(
    'CIRCLE_TURNS_MIN',
    'commercial',
    'integer',
    'turnos',
    'Con MAX, sustituye a CIRCLE_DURATION_OPTIONS',
  ),
  gate('CIRCLE_TURNS_MAX', 'commercial', 'integer', 'turnos'),
  gate(
    'CIRCLE_CADENCES_ENABLED',
    'commercial',
    'list',
    undefined,
    'Cada cadencia habilitada necesita su plantilla aprobada',
  ),
  gate('CIRCLE_ASSIGNMENT_STRATEGY', 'commercial', 'string', undefined, 'fill_oldest | always_new'),
  gate(
    'CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS',
    'commercial',
    'integer',
    'bps',
    'Margen del pozo al emparejar (COPAYNI-155); 0 = solo coincidencia exacta',
  ),
  gate(
    'CIRCLE_ORIGINATION_MODE',
    'commercial',
    'string',
    undefined,
    'immediate | queue (COPAYNI-157); queue hace nacer la junta con todos sus integrantes',
  ),
  gate(
    'CIRCLE_ORIGINATE_MAX_OPEN_PER_BASKET',
    'commercial',
    'integer',
    'juntas',
    'Juntas abiertas a la vez por persona y cesta (COPAYNI-156); 0 = sin tope',
  ),
  gate(
    'CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS',
    'commercial',
    'integer',
    'bps',
    'Llenado desde el que una junta abierta deja de bloquear su cesta (COPAYNI-156); 10000 = sin' +
      ' desbordamiento',
  ),
  gate('CIRCLE_START_OFFSET_MONTHS', 'commercial', 'integer', 'meses'),
  gate(
    'CIRCLE_MIN_JOIN_WINDOW_DAYS',
    'commercial',
    'integer',
    'días',
    'Suelo de la ventana para reunir gente (COPAYNI-149); 0 = sin suelo',
  ),
  gate('RECOMMENDED_CIRCLES_LIMIT', 'commercial', 'integer', 'juntas'),
  gate(
    'TRUST_FASTEST_MIN_COMPLETED_CIRCLES',
    'risk',
    'integer',
    'juntas',
    'Historial que pide cobrar primero en una junta pública; la privada tiene el suyo (COPAYNI-168)',
  ),
  gate(
    'TRUST_PRIVATE_FASTEST_MIN_COMPLETED_CIRCLES',
    'risk',
    'integer',
    'juntas',
    'Lo mismo en una junta privada (COPAYNI-168); separado para que subir el público no la cierre',
  ),
  gate(
    'TRUST_INCOME_CHECK',
    'risk',
    'string',
    undefined,
    'required | not_required: si el turno intermedio de una pública pide comprobante (COPAYNI-48)',
  ),
  gate(
    'TRUST_PRIVATE_INCOME_CHECK',
    'risk',
    'string',
    undefined,
    'Lo mismo en una privada (COPAYNI-168); not_required = la garantía la aporta el grupo',
  ),
  gate('GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE', 'risk', 'integer', 'cuotas'),
  gate(
    'JOIN_IDENTITY_CHECK',
    'identity',
    'string',
    undefined,
    'assume_verified | assume_unverified | real',
  ),
  gate('JOIN_MONTHLY_PAYIN_LIMIT', 'risk', 'integer', 'unidades menores', '0 = sin límite'),
  gate(
    'ORIGINATE_MIN_PAID_INSTALLMENTS',
    'risk',
    'integer',
    'cuotas',
    'Permiso para abrir junta (COPAYNI-153); 0 = cualquiera puede',
  ),
  gate(
    'ORIGINATE_MIN_COMPLETED_CIRCLES',
    'risk',
    'integer',
    'juntas',
    'Requisito adicional de la junta pública; la privada tiene el suyo (COPAYNI-151)',
  ),
  gate(
    'ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES',
    'risk',
    'integer',
    'juntas',
    'Lo mismo para la junta privada (COPAYNI-163); 0 = la garantía la aporta el grupo',
  ),
  gate(
    'ORIGINATE_MAX_EXPULSIONS',
    'risk',
    'integer',
    'expulsiones',
    'Expulsiones toleradas al abrir junta, de cualquier visibilidad (COPAYNI-163)',
  ),
  gate('PAYIN_LIMIT_INCOME_SHARE_BPS', 'risk', 'integer', 'bps'),
  gate('PAYOUT_METHODS', 'commercial', 'list'),
  gate('PAYOUT_METHODS_UNAVAILABLE', 'commercial', 'list'),
  gate('PAYOUT_METHODS_NO_CHARGE', 'commercial', 'list'),
  gate('SAVING_PLANS', 'commercial', 'map', 'plan:monto'),
  gate('SAVING_PROGRAM_MAX', 'commercial', 'integer', 'unidades menores'),
  gate('REFERRAL_MAX_REWARDED_INVITES', 'commercial', 'integer', 'invitaciones'),
  gate('REFERRAL_LINK_BASE_URL', 'commercial', 'string'),
  gate(
    'CIRCLE_INVITE_LINK_BASE_URL',
    'commercial',
    'string',
    undefined,
    'Base del enlace de invitación a una junta privada (COPAYNI-161). Aparte de la de referidos: aquella invita a la app, esta a una junta concreta, y cambiará cuando existan los enlaces universales',
  ),
  gate('NOTIFICATION_DUE_SOON_DAYS', 'operational', 'integer', 'días'),
  gate('NOTIFICATION_DUE_SOON_DAYS_BY_CADENCE', 'operational', 'map', 'cadencia:días'),
  gate('IDENTITY_CONSENT_VERSION', 'identity', 'string'),
  gate('IDENTITY_MAX_REJECTED_ATTEMPTS', 'identity', 'integer', 'intentos'),
  gate('IDENTITY_SESSION_TTL_HOURS', 'identity', 'integer', 'horas'),
  gate('STAFF_APPROVAL_TTL_HOURS', 'operational', 'integer', 'horas'),
  gate('SUPPORTED_CURRENCIES', 'commercial', 'list'),
  gate('EXCHANGE_RATES', 'commercial', 'map', 'moneda:tasa'),
  {
    key: 'DEFAULT_CURRENCY',
    domain: 'commercial',
    group: 'entry_gate',
    type: 'string',
    editable: false,
    note: 'Cambiarla reinterpretaría todo importe guardado: no se publica, se migra',
  },
  {
    key: 'BUSINESS_TIME_ZONE',
    domain: 'operational',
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
export const PARAMETER_PROPOSERS = ['operations', 'finance', 'super_admin'] as const;

/**
 * Quién propone cada **dominio** (COPAYNI-141).
 *
 * Es la propuesta que el propio ticket hace —«riesgo y precio los lleve finanzas con aprobación de
 * `super_admin`, y el catálogo comercial lo lleve producto»— traducida a los cinco roles que
 * existen en el proveedor de identidad, donde no hay ni «riesgo» ni «producto»: riesgo lo cubre
 * `finance` y producto lo cubre `operations`.
 *
 * **Pendiente de confirmar con el PO, y la regla definitiva depende de BO6.** Está en un solo
 * sitio a propósito: corregir el mapeo es editar esta tabla, no buscar condiciones por el código.
 *
 * `identity` no la lleva finanzas: cambiar el consentimiento o los intentos de verificación es
 * cumplimiento, no dinero. `operational` tampoco: son plazos y la zona de negocio.
 */
export const PARAMETER_DOMAIN_PROPOSERS: Record<ParameterDomain, readonly string[]> = {
  risk: ['finance', 'super_admin'],
  pricing: ['finance', 'super_admin'],
  commercial: ['operations', 'finance', 'super_admin'],
  identity: ['operations', 'super_admin'],
  operational: ['operations', 'super_admin'],
};

/**
 * Quién aprueba, por **retroactividad**. Es una reja distinta de la del dominio y se exigen las
 * dos: tener el dominio no basta para aprobar lo que alcanza a condiciones ya firmadas.
 */
export const PARAMETER_APPROVERS: Record<RetroactivityGroup, readonly string[]> = {
  frozen_on_accept: ['super_admin'],
  read_at_runtime: ['super_admin'],
  entry_gate: ['finance', 'super_admin'],
};

/**
 * Si esos roles llevan el **dominio** de ese parámetro.
 *
 * No mira `editable` a propósito: que un parámetro no se pueda cambiar en caliente no es una
 * falta de permiso de la persona, es una propiedad del parámetro, y responder «tu rol no puede»
 * a algo que nadie puede sería mentirle. Esa otra reja la pone la validación, con su motivo.
 */
export const canProposeParameter = (
  definition: ParameterDefinition,
  roles: readonly string[],
): boolean => roles.some((role) => PARAMETER_DOMAIN_PROPOSERS[definition.domain].includes(role));

/**
 * Si esos roles pueden **decidir** ese parámetro: hace falta el dominio **y** la retroactividad.
 * Quien gestiona el catálogo comercial no aprueba un cambio que alcance a lo ya firmado.
 */
export const canApproveParameter = (
  definition: ParameterDefinition,
  roles: readonly string[],
): boolean =>
  roles.some((role) => PARAMETER_DOMAIN_PROPOSERS[definition.domain].includes(role)) &&
  roles.some((role) => PARAMETER_APPROVERS[definition.group].includes(role));

const BY_KEY = new Map(PARAMETER_CATALOG.map((definition) => [definition.key, definition]));

/** La definición de un parámetro, o `undefined` si no es un parámetro de negocio. */
export const parameterDefinition = (key: string): ParameterDefinition | undefined =>
  BY_KEY.get(key);

/** Si esa clave se puede resolver por el puerto de parámetros, en lugar de solo por el entorno. */
export const isBusinessParameter = (key: string): boolean => BY_KEY.has(key);
