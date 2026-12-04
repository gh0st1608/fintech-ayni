/** Qué alcanza un cambio de parámetro (docs/api/admin.md, COPAYNI-129). */
export const RETROACTIVITY_GROUPS = ['frozen_on_accept', 'read_at_runtime', 'entry_gate'] as const;
export type RetroactivityGroup = (typeof RETROACTIVITY_GROUPS)[number];

export const PARAMETER_TYPES = ['integer', 'decimal', 'boolean', 'string', 'list', 'map'] as const;
export type ParameterType = (typeof PARAMETER_TYPES)[number];

/** `unset`: está en el catálogo y nadie lo configuró. */
/**
 * De qué trata el parámetro: un eje **distinto** de la retroactividad, y el que decide el permiso
 * (COPAYNI-141). La retroactividad dice a quién alcanza un cambio; el dominio, quién lo lleva.
 */
export const PARAMETER_DOMAINS = [
  'risk',
  'pricing',
  'commercial',
  'identity',
  'operational',
] as const;
export type ParameterDomain = (typeof PARAMETER_DOMAINS)[number];

export const DOMAIN_LABELS: Record<ParameterDomain, string> = {
  risk: 'Riesgo',
  pricing: 'Precio y comisiones',
  commercial: 'Catálogo comercial',
  identity: 'Identidad',
  operational: 'Operación',
};

export const PARAMETER_SOURCES = ['version', 'environment', 'unset'] as const;
export type ParameterSource = (typeof PARAMETER_SOURCES)[number];

export interface ParameterVersionInfo {
  /** `YYYY-MM-DD` en la zona del negocio. */
  effectiveFrom: string;
  proposedBy: string;
  approvedBy: string;
  reason: string;
  publishedAt: Date;
}

export interface BusinessParameter {
  /** La misma clave que la variable de entorno. */
  key: string;
  group: RetroactivityGroup;
  type: ParameterType;
  domain: ParameterDomain;
  unit: string | null;
  /** Si **esta persona** puede proponer un cambio: depende de sus roles (COPAYNI-141). */
  editable: boolean;
  /** Si el parámetro se puede cambiar en caliente, para cualquiera. */
  configurable: boolean;
  /** Por qué está en ese grupo, o por qué no es editable. */
  note: string | null;
  /** Texto canónico vigente; `null` si nadie lo configuró. */
  value: string | null;
  source: ParameterSource;
  version: ParameterVersionInfo | null;
}

export interface BusinessParameters {
  items: BusinessParameter[];
  /** `YYYY-MM-DD`: fecha de negocio con la que se resolvió la vigencia. */
  asOf: string;
}

/**
 * Qué significa cada grupo para quien mira la pantalla. Es la única cosa que de verdad hay que
 * entender antes de cambiar un valor: decide a quién alcanza el cambio.
 */
export const GROUP_LABELS: Record<RetroactivityGroup, string> = {
  frozen_on_accept: 'Se congela al aceptar',
  read_at_runtime: 'Lo relee el motor',
  entry_gate: 'Puerta de entrada',
};

export const GROUP_HELP: Record<RetroactivityGroup, string> = {
  frozen_on_accept:
    'El valor se copia cuando la persona acepta y se lee desde ahí. Un cambio solo alcanza a' +
    ' quien acepte después: nadie que ya firmó cambia de cuota.',
  read_at_runtime:
    'El motor lo relee en cada corrida. La mora ya se congela en la junta al empezar a aportar,' +
    ' así que un cambio solo alcanza a juntas que arranquen después.',
  entry_gate:
    'Solo gobierna uniones y juntas nuevas. Nada en curso lo consulta, así que un cambio se nota' +
    ' en lo que se ofrece desde la vigencia.',
};

export const SOURCE_LABELS: Record<ParameterSource, string> = {
  version: 'Versión publicada',
  environment: 'Del despliegue',
  unset: 'Sin configurar',
};

/** El orden en que se revisa: por cuánto alcanza un cambio, de menos a más. */
export const GROUP_ORDER: readonly RetroactivityGroup[] = [
  'entry_gate',
  'frozen_on_accept',
  'read_at_runtime',
];

/** Lo que una propuesta de cambio alcanzaría (COPAYNI-136). */
export interface ChangeImpact {
  group: RetroactivityGroup;
  /** Cosas ya existentes alcanzadas. Cero no es una promesa: es el resultado de contar. */
  reached: number;
  outOf: number;
  explanation: string;
  removed: string[];
  added: string[];
}

export interface InvariantViolation {
  /** La regla incumplida, nombrando los valores en conflicto. */
  invariant: string;
  keys: string[];
}

export const PROPOSAL_STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export interface ParameterProposal {
  id: string;
  parameterKey: string;
  value: string;
  effectiveFrom: string;
  reason: string;
  status: ProposalStatus;
  proposedBy: { staffId: string; email: string | null };
  proposedAt: Date;
  expiresAt: Date;
  decidedBy: { staffId: string; email: string | null } | null;
  decidedAt: Date | null;
  decisionReason: string | null;
}

export const HISTORY_KINDS = ['published', 'rejected'] as const;
export type HistoryEntryKind = (typeof HISTORY_KINDS)[number];

export const HISTORY_STATES = ['effective', 'superseded', 'scheduled', 'rejected'] as const;
export type HistoryEntryState = (typeof HISTORY_STATES)[number];

/** Una decisión del historial: lo que se publicó o lo que se rechazó (COPAYNI-140). */
export interface ParameterVersionEntry {
  kind: HistoryEntryKind;
  /** `scheduled` todavía no entró: sin esto se leería como vigente. */
  state: HistoryEntryState;
  effectiveFrom: string;
  value: string;
  proposedBy: string;
  /** Quién aprobó, o quién rechazó. */
  decidedBy: string;
  reason: string;
  rejectionReason: string | null;
  /** Cuándo se decidió. */
  at: Date;
}

export const HISTORY_STATE_LABELS: Record<HistoryEntryState, string> = {
  effective: 'Rige hoy',
  superseded: 'Reemplazada',
  scheduled: 'Pendiente de entrar',
  rejected: 'Rechazada',
};

export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  pending: 'Pendiente',
  approved: 'Aprobada',
  rejected: 'Rechazada',
  expired: 'Vencida',
};

/**
 * Quién puede aprobar cada grupo (COPAYNI-141). La UI la usa para no ofrecer lo que el backend va
 * a rechazar; la autorización real es la del backend.
 */
export const APPROVERS_BY_GROUP: Record<RetroactivityGroup, readonly string[]> = {
  frozen_on_accept: ['super_admin'],
  read_at_runtime: ['super_admin'],
  entry_gate: ['finance', 'super_admin'],
};

/** Quién lleva cada dominio (COPAYNI-141). Provisional hasta que el PO confirme el mapeo. */
export const PROPOSERS_BY_DOMAIN: Record<ParameterDomain, readonly string[]> = {
  risk: ['finance', 'super_admin'],
  pricing: ['finance', 'super_admin'],
  commercial: ['operations', 'finance', 'super_admin'],
  identity: ['operations', 'super_admin'],
  operational: ['operations', 'super_admin'],
};
