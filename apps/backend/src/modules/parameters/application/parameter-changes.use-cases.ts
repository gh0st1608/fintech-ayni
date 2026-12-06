import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  STAFF_APPROVAL_SETTINGS_RESOLVER,
  type StaffApprovalSettingsResolverPort,
} from './approval-settings-resolvers';

import { CLOCK, type ClockPort } from '../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../shared/domain/value-objects/local-date';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/errors/app-error';
import {
  STAFF_APPROVALS,
  type StaffApprovalsPort,
} from '../../circles/application/ports/staff-approvals.port';
import {
  ApprovalNotPendingError,
  effectiveStatus,
  isParameterVersion,
  type ParameterVersionProposal,
  type StaffActor,
  type StaffApproval,
} from '../../circles/domain/staff-approval';
import {
  canApproveParameter,
  canProposeParameter,
  PARAMETER_APPROVERS,
  PARAMETER_CATALOG,
  PARAMETER_DOMAIN_PROPOSERS,
  type ParameterDefinition,
  parameterDefinition,
  type RetroactivityGroup,
} from '../domain/catalog';
import { type InvariantViolation, validateParameterChange } from './validate-change';
import {
  BusinessParametersService,
  PARAMETER_ENVIRONMENT,
  type ParameterEnvironment,
} from './business-parameters.service';
import { PARAMETER_IMPACT, type ParameterImpactPort } from './impact.port';
import { PARAMETER_VERSIONS, type ParameterVersionsPort } from './ports';

const ACTION = 'business_parameter.version' as const;
const HOUR_MS = 60 * 60 * 1000;

/** Un cambio propuesto que no cumple los invariantes del dominio (COPAYNI-135). */
export class InvariantViolatedError extends ValidationError {
  constructor(readonly violations: readonly InvariantViolation[]) {
    super(violations.map(({ invariant }) => invariant).join(' · '), {
      invariants: violations.map(({ keys }) => keys.join(',')).join(';'),
    });
  }
}

/**
 * La vigencia de la propuesta ya pasó mientras esperaba una decisión (COPAYNI-137). No se publica
 * con efecto retroactivo: hay que proponerla de nuevo con una fecha futura.
 */
export class EffectiveDatePassedError extends ConflictError {
  constructor(effectiveFrom: string) {
    super(
      'PARAMETER_EFFECTIVE_DATE_PASSED',
      `La vigencia ${effectiveFrom} ya pasó: propón el cambio otra vez con una fecha futura`,
      { effectiveFrom },
    );
  }
}

/** Ya hay una propuesta pendiente sobre ese parámetro: primero se resuelve la anterior. */
export class ProposalAlreadyPendingError extends ConflictError {
  constructor(parameterKey: string) {
    super('PARAMETER_PROPOSAL_PENDING', `${parameterKey} ya tiene una propuesta pendiente`, {
      parameterKey,
    });
  }
}

/**
 * A quién alcanzaría el cambio, por grupo de retroactividad (COPAYNI-136).
 *
 * `reached` es el número que importa: cuántas cosas **ya existentes** quedarían alcanzadas. Que
 * sea cero no es una promesa, es el resultado de contar.
 */
export interface ChangeImpact {
  group: RetroactivityGroup;
  /** Cosas ya existentes que el cambio alcanzaría. */
  reached: number;
  /** El universo en el que se cuenta, para leer el número anterior. */
  outOf: number;
  /** Qué se cuenta, en una frase. */
  explanation: string;
  /** Valores que el cambio deja de ofrecer, cuando el parámetro es una lista. */
  removed: string[];
  /** Valores que el cambio empieza a ofrecer. */
  added: string[];
}

export interface ProposeParameterChangeCommand {
  parameterKey: string;
  value: string;
  /** `YYYY-MM-DD`: nunca hoy ni antes. */
  effectiveFrom: string;
  reason: string;
  staff: StaffActor;
  /** Los roles de quien propone, para la regla por dominio (COPAYNI-141). */
  roles: readonly string[];
}

const assertReason = (reason: string): string => {
  const trimmed = reason.trim();
  if (trimmed.length < 10) {
    throw new ValidationError('Escribe el motivo del cambio', { reason: 'required' });
  }
  return trimmed;
};

/**
 * Propone un valor nuevo para un parámetro (COPAYNI-136). **No publica nada:** crea una propuesta
 * que otra persona tiene que aprobar, sobre el mismo riel de `staff_approvals` que el fondo de
 * garantía (COPAYNI-73).
 */
@Injectable()
export class ProposeParameterChangeUseCase {
  private readonly logger = new Logger('BusinessParameters');

  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(STAFF_APPROVAL_SETTINGS_RESOLVER)
    private readonly settings: StaffApprovalSettingsResolverPort,
    @Inject(PARAMETER_VERSIONS) private readonly versions: ParameterVersionsPort,
    @Inject(PARAMETER_ENVIRONMENT) private readonly environment: ParameterEnvironment,
    @Inject(PARAMETER_IMPACT) private readonly impact: ParameterImpactPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(
    command: ProposeParameterChangeCommand,
  ): Promise<{ approval: StaffApproval; impact: ChangeImpact }> {
    const definition = parameterDefinition(command.parameterKey);
    if (!definition) {
      throw new NotFoundError(
        `${command.parameterKey} no es un parámetro de negocio`,
        'UNKNOWN_BUSINESS_PARAMETER',
      );
    }
    // El rol que basta para el catálogo comercial no basta para un parámetro de riesgo
    // (COPAYNI-141). El guardia de la ruta no puede decidirlo: depende del parámetro.
    if (!canProposeParameter(definition, command.roles)) {
      throw new ForbiddenError(
        `Proponer un parámetro de ${definition.domain} exige ` +
          PARAMETER_DOMAIN_PROPOSERS[definition.domain].join(' o '),
      );
    }
    const reason = assertReason(command.reason);
    const now = this.clock.now();
    const today = LocalDate.fromDate(now, this.environment.timeZone);
    const effectiveFrom = this.assertFutureDate(command.effectiveFrom, today);

    /*
     * El plazo **vigente** de la propuesta, por el mismo puerto que todo lo demás (COPAYNI-133).
     * Que el riel de parámetros resuelva su propio plazo por el puerto de parámetros suena
     * circular y no lo es: el resolutor lee la tabla de versiones, y esto lee el resolutor. Tener
     * una sola fuente es lo que evita que el plazo de esta clase de propuesta se separe del de
     * las del fondo de garantía, que comparten tabla y pantalla.
     */
    const [current, { ttlHours }] = await Promise.all([
      this.currentValues(today),
      this.settings.current(),
    ]);
    const violations = validateParameterChange({
      current,
      key: command.parameterKey,
      value: command.value,
    });
    if (violations.length > 0) throw new InvariantViolatedError(violations);

    await this.assertNoPending(command.parameterKey, now);

    const approval = await this.approvals.create({
      id: randomUUID(),
      action: ACTION,
      payload: {
        parameterKey: command.parameterKey,
        value: command.value,
        effectiveFrom: effectiveFrom.toString(),
        reason,
      },
      status: 'pending',
      proposedBy: command.staff,
      proposedAt: now,
      expiresAt: new Date(now.getTime() + ttlHours * HOUR_MS),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    });
    this.logger.log({
      event: 'parameters.change_proposed',
      parameterKey: command.parameterKey,
      approvalId: approval.id,
      effectiveFrom: effectiveFrom.toString(),
    });
    return {
      approval,
      impact: await this.impactOf(definition, current.get(command.parameterKey), command.value),
    };
  }

  /** La vista previa sin proponer, para que el formulario la muestre antes de enviar. */
  async preview(
    parameterKey: string,
    value: string,
  ): Promise<{ impact: ChangeImpact; violations: InvariantViolation[] }> {
    const definition = parameterDefinition(parameterKey);
    if (!definition) {
      throw new NotFoundError(
        `${parameterKey} no es un parámetro de negocio`,
        'UNKNOWN_BUSINESS_PARAMETER',
      );
    }
    const today = LocalDate.fromDate(this.clock.now(), this.environment.timeZone);
    const current = await this.currentValues(today);
    return {
      violations: validateParameterChange({ current, key: parameterKey, value }),
      impact: await this.impactOf(definition, current.get(parameterKey), value),
    };
  }

  /**
   * La vigencia nunca es hoy ni antes: deja ventana de revisión y de vuelta atrás antes de que el
   * valor rija. Es además lo que la base exige, que rechaza una vigencia anterior a la
   * publicación, y al aprobar la publicación es posterior a la propuesta.
   */
  private assertFutureDate(raw: string, today: LocalDate): LocalDate {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw new ValidationError('La vigencia es una fecha YYYY-MM-DD', {
        effectiveFrom: 'invalid',
      });
    }
    const date = LocalDate.parse(raw);
    if (!date.isAfter(today)) {
      throw new ValidationError('La vigencia tiene que ser posterior a hoy', {
        effectiveFrom: 'not_future',
      });
    }
    return date;
  }

  /** El conjunto que está vigente hoy: la versión publicada de cada clave, o el entorno. */
  private async currentValues(today: LocalDate): Promise<Map<string, string>> {
    const effective = await this.versions.effectiveOn(today);
    const current = new Map<string, string>();
    for (const [key, version] of effective) current.set(key, version.value);
    // El entorno rellena lo que no tiene versión publicada (COPAYNI-133).
    for (const { key } of PARAMETER_CATALOG) {
      if (current.has(key)) continue;
      const fromEnvironment = this.environment.canonical(key);
      if (fromEnvironment !== undefined) current.set(key, fromEnvironment);
    }
    return current;
  }

  private async assertNoPending(parameterKey: string, now: Date): Promise<void> {
    const pending = await this.approvals.list({
      action: ACTION,
      status: 'pending',
      limit: 100,
      cursor: null,
      now,
    });
    const clash = pending.items.find(
      (approval) => isParameterVersion(approval) && approval.payload.parameterKey === parameterKey,
    );
    if (clash) throw new ProposalAlreadyPendingError(parameterKey);
  }

  /**
   * Qué alcanzaría el cambio. Cada grupo se cuenta distinto porque significan cosas distintas:
   *
   * - **Congelado:** las membresías sin precio congelado, que son las únicas que se recotizarían.
   *   Desde COPAYNI-131 la columna es `NOT NULL`, así que es cero y lo garantiza la base.
   * - **Se relee en ejecución:** las juntas que aportan y todavía no fijaron su política de mora.
   *   Desde COPAYNI-130 las fija la primera corrida, así que tiende a cero.
   * - **Puerta de entrada:** no alcanza a nada existente; lo que cambia es la oferta, y para una
   *   lista se dice qué valores entran y qué valores salen.
   */
  private async impactOf(
    definition: ParameterDefinition,
    currentValue: string | undefined,
    value: string,
  ): Promise<ChangeImpact> {
    const diff = listDiff(definition, currentValue, value);
    if (definition.group === 'frozen_on_accept') {
      const reached = await this.impact.membershipsWithoutFrozenPrice();
      return {
        group: definition.group,
        reached,
        outOf: reached,
        explanation:
          'Membresías existentes que se recotizarían. El precio se congela al aceptar' +
          ' (COPAYNI-55) y la columna es obligatoria (COPAYNI-131), así que ninguna cambia de' +
          ' cuota: el cambio solo alcanza a quien acepte desde la vigencia.',
        ...diff,
      };
    }
    if (definition.group === 'read_at_runtime') {
      const [reached, outOf] = await Promise.all([
        this.impact.runningCirclesWithoutFrozenPolicy(),
        this.impact.runningCircles(),
      ]);
      return {
        group: definition.group,
        reached,
        outOf,
        explanation:
          reached === 0
            ? 'Ninguna junta en curso queda alcanzada: todas tienen su política de mora congelada' +
              ' (COPAYNI-130), así que el cambio rige solo para las que arranquen desde la vigencia.'
            : `${reached} de ${outOf} juntas en curso todavía no fijaron su política y quedarían` +
              ' alcanzadas. Las fija la primera corrida del motor; conviene esperarla antes de' +
              ' publicar.',
        ...diff,
      };
    }
    return {
      group: definition.group,
      reached: 0,
      outOf: 0,
      explanation: 'Nada en curso lo consulta: gobierna uniones y juntas nuevas desde la vigencia.',
      ...diff,
    };
  }
}

/** Qué valores entran y salen, cuando el parámetro es una lista o un mapa. */
function listDiff(
  definition: ParameterDefinition,
  currentValue: string | undefined,
  value: string,
): { removed: string[]; added: string[] } {
  if (definition.type !== 'list' && definition.type !== 'map') return { removed: [], added: [] };
  const split = (raw: string | undefined): string[] =>
    (raw ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  const before = split(currentValue);
  const after = split(value);
  return {
    removed: before.filter((entry) => !after.includes(entry)),
    added: after.filter((entry) => !before.includes(entry)),
  };
}

/**
 * Aprueba o rechaza una propuesta de cambio (COPAYNI-137). Al aprobar, **publica la versión**: es
 * el único camino por el que un valor nuevo entra en vigor.
 *
 * Quien aprueba no puede ser quien propuso, y eso lo impone el riel en la base, no esta clase.
 */
@Injectable()
export class DecideParameterChangeUseCase {
  private readonly logger = new Logger('BusinessParameters');

  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(PARAMETER_VERSIONS) private readonly versions: ParameterVersionsPort,
    @Inject(PARAMETER_ENVIRONMENT) private readonly environment: ParameterEnvironment,
    @Inject(BusinessParametersService) private readonly parameters: BusinessParametersService,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  /** El conjunto vigente hoy, igual que al proponer: versión publicada de cada clave, o entorno. */
  private async currentValues(today: LocalDate): Promise<Map<string, string>> {
    const effective = await this.versions.effectiveOn(today);
    const current = new Map<string, string>();
    for (const [key, version] of effective) current.set(key, version.value);
    for (const { key } of PARAMETER_CATALOG) {
      if (current.has(key)) continue;
      const fromEnvironment = this.environment.canonical(key);
      if (fromEnvironment !== undefined) current.set(key, fromEnvironment);
    }
    return current;
  }

  async execute(props: {
    id: string;
    decision: 'approved' | 'rejected';
    reason: string | null;
    staff: StaffActor;
    /** Los roles de quien decide, para la regla por grupo (COPAYNI-141). */
    roles: readonly string[];
  }): Promise<StaffApproval> {
    const now = this.clock.now();
    const approval = await this.approvals.find(props.id);
    if (!approval || !isParameterVersion(approval)) {
      throw new NotFoundError('No existe esa propuesta', 'APPROVAL_NOT_FOUND');
    }
    // El rol que basta para la puerta de entrada no basta para un parámetro de riesgo
    // (COPAYNI-141). El guardia del controlador no puede decidirlo: depende del parámetro.
    const definition = parameterDefinition(approval.payload.parameterKey);
    if (!definition) {
      throw new NotFoundError('No existe esa propuesta', 'APPROVAL_NOT_FOUND');
    }
    if (!canApproveParameter(definition, props.roles)) {
      throw new ForbiddenError(
        `Decidir un parámetro de ${definition.domain} que ${definition.group} exige ` +
          `${PARAMETER_DOMAIN_PROPOSERS[definition.domain].join(' o ')} y ` +
          PARAMETER_APPROVERS[definition.group].join(' o '),
      );
    }
    /*
     * Aprobar exige las dos comprobaciones que proponer no basta para garantizar (COPAYNI-137).
     * Rechazar no: una propuesta que dejó de valer se tiene que poder cerrar.
     */
    if (props.decision === 'approved') {
      const today = LocalDate.fromDate(now, this.environment.timeZone);
      // 1. La vigencia pudo quedarse atrás mientras la propuesta esperaba. Sin esto, la base la
      //    rechazaría con su trigger de no-retroactividad y quien aprueba vería un error genérico.
      if (!LocalDate.parse(approval.payload.effectiveFrom).isAfter(today)) {
        throw new EffectiveDatePassedError(approval.payload.effectiveFrom);
      }
      // 2. Entre proponer y aprobar pudo cambiar **otro** parámetro y dejar este sin sentido:
      //    bajar la gracia de la semanal es válido hasta que alguien deshabilita esa cadencia.
      //    No se auto-rechaza: se niega la aprobación y la propuesta sigue pendiente, para que
      //    una persona decida si la cierra o la reescribe.
      const violations = validateParameterChange({
        current: await this.currentValues(today),
        key: approval.payload.parameterKey,
        value: approval.payload.value,
      });
      if (violations.length > 0) throw new InvariantViolatedError(violations);
    }
    const decided = await this.approvals.decide({
      id: props.id,
      status: props.decision,
      by: props.staff,
      at: now,
      reason: props.decision === 'rejected' ? props.reason : null,
    });
    if (!decided) {
      const current = await this.approvals.find(props.id);
      throw new ApprovalNotPendingError(current ? effectiveStatus(current, now) : 'expired');
    }
    if (decided.status !== 'approved' || !isParameterVersion(decided)) return decided;

    const { parameterKey, value, effectiveFrom, reason } = decided.payload;
    try {
      await this.versions.publish({
        parameterKey,
        value,
        effectiveFrom: LocalDate.parse(effectiveFrom),
        proposedBy: decided.proposedBy.email ?? decided.proposedBy.staffId,
        approvedBy: props.staff.email ?? props.staff.staffId,
        reason,
      });
    } catch (error) {
      // La propuesta vuelve a pendiente: aprobada sin publicar sería una mentira en la auditoría.
      await this.approvals.reopen(decided.id);
      this.logger.error({
        event: 'parameters.publish_failed',
        approvalId: decided.id,
        parameterKey,
        reason: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    // Sin esto, la lectura seguiría devolviendo el valor anterior hasta el cambio de día.
    this.parameters.invalidate();
    this.logger.log({
      event: 'parameters.version_published',
      parameterKey,
      effectiveFrom,
      approvalId: decided.id,
    });
    return decided;
  }
}

/** Las propuestas de cambio de parámetros, de la más reciente a la más antigua (COPAYNI-137). */
@Injectable()
export class ListParameterProposalsUseCase {
  constructor(
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(filter: {
    status?: 'pending' | 'approved' | 'rejected' | 'expired';
    limit: number;
    cursor: string | null;
  }): Promise<{ items: StaffApproval[]; nextCursor: string | null }> {
    const now = this.clock.now();
    const page = await this.approvals.list({ ...filter, action: ACTION, now });
    return {
      items: page.items.map((approval) => ({
        ...approval,
        status: effectiveStatus(approval, now),
      })),
      nextCursor: page.nextCursor,
    };
  }
}

/**
 * Una entrada del historial (COPAYNI-140). `published` rige o regirá; `rejected` nunca llegó a
 * regir, y aparece porque la pregunta de una auditoría —«por qué a esta persona se le cobró
 * esto»— se responde igual de bien sabiendo qué se decidió **no** cambiar.
 */
export type HistoryEntryKind = 'published' | 'rejected';

/**
 * `effective` rige hoy, `superseded` rigió y la reemplazó una posterior, `scheduled` todavía no
 * entró. Sin esta distinción el historial mostraría como vigente un valor con vigencia futura.
 */
export type HistoryEntryState = 'effective' | 'superseded' | 'scheduled' | 'rejected';

export interface HistoryEntry {
  kind: HistoryEntryKind;
  state: HistoryEntryState;
  value: string;
  /** `YYYY-MM-DD`; la fecha desde la que regiría. */
  effectiveFrom: string;
  proposedBy: string;
  /** Quién aprobó, o quién rechazó. */
  decidedBy: string;
  reason: string;
  /** El motivo del rechazo; `null` en una publicada. */
  rejectionReason: string | null;
  /** Cuándo ocurrió: la publicación o el rechazo. */
  at: Date;
}

/**
 * El historial de un parámetro: lo que se publicó y lo que se rechazó (COPAYNI-140).
 *
 * Se ordena por **cuándo se decidió**, no por vigencia, y es una decisión: un rechazo no tiene
 * vigencia que lo sitúe, y lo que se lee en una auditoría es la secuencia de decisiones. La
 * vigencia de cada entrada va en su propio campo.
 */
@Injectable()
export class ListParameterVersionsUseCase {
  constructor(
    @Inject(PARAMETER_VERSIONS) private readonly versions: ParameterVersionsPort,
    @Inject(STAFF_APPROVALS) private readonly approvals: StaffApprovalsPort,
    @Inject(PARAMETER_ENVIRONMENT) private readonly environment: ParameterEnvironment,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(parameterKey: string, asOf?: string): Promise<HistoryEntry[]> {
    if (!parameterDefinition(parameterKey)) {
      throw new NotFoundError(
        `${parameterKey} no es un parámetro de negocio`,
        'UNKNOWN_BUSINESS_PARAMETER',
      );
    }
    const today = asOf
      ? LocalDate.parse(asOf)
      : LocalDate.fromDate(this.clock.now(), this.environment.timeZone);
    const published = await this.versions.historyOf(parameterKey);
    // `historyOf` ya viene de la más reciente: la primera que no es futura es la que rige.
    const effective = published.find((version) => !version.effectiveFrom.isAfter(today));
    const entries: HistoryEntry[] = published.map((version) => ({
      kind: 'published',
      state: version.effectiveFrom.isAfter(today)
        ? 'scheduled'
        : version === effective
          ? 'effective'
          : 'superseded',
      value: version.value,
      effectiveFrom: version.effectiveFrom.toString(),
      proposedBy: version.proposedBy,
      decidedBy: version.approvedBy,
      reason: version.reason,
      rejectionReason: null,
      at: version.publishedAt,
    }));
    entries.push(...(await this.rejected(parameterKey)));
    return entries.sort((a, b) => b.at.getTime() - a.at.getTime());
  }

  /** Las propuestas que se decidieron y no se publicaron, con su motivo de rechazo. */
  private async rejected(parameterKey: string): Promise<HistoryEntry[]> {
    const page = await this.approvals.list({
      action: ACTION,
      status: 'rejected',
      limit: 100,
      cursor: null,
      now: this.clock.now(),
    });
    return page.items
      .filter(
        (approval) =>
          isParameterVersion(approval) && approval.payload.parameterKey === parameterKey,
      )
      .map((approval) => {
        const payload = (approval as StaffApproval & { payload: ParameterVersionProposal }).payload;
        return {
          kind: 'rejected' as const,
          state: 'rejected' as const,
          value: payload.value,
          effectiveFrom: payload.effectiveFrom,
          proposedBy: approval.proposedBy.email ?? approval.proposedBy.staffId,
          decidedBy: approval.decidedBy?.email ?? approval.decidedBy?.staffId ?? '',
          reason: payload.reason,
          rejectionReason: approval.decisionReason,
          at: approval.decidedAt ?? approval.proposedAt,
        };
      });
  }
}
