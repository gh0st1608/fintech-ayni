import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';

import { CLOCK, type ClockPort } from '../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../shared/domain/value-objects/local-date';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/errors/app-error';
import {
  STAFF_APPROVAL_SETTINGS,
  STAFF_APPROVALS,
  type StaffApprovalSettings,
  type StaffApprovalsPort,
} from '../../circles/application/ports/staff-approvals.port';
import {
  ApprovalNotPendingError,
  effectiveStatus,
  isParameterVersion,
  type StaffActor,
  type StaffApproval,
} from '../../circles/domain/staff-approval';
import {
  PARAMETER_APPROVERS,
  PARAMETER_CATALOG,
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
import { PARAMETER_VERSIONS, type ParameterVersion, type ParameterVersionsPort } from './ports';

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
    @Inject(STAFF_APPROVAL_SETTINGS) private readonly settings: StaffApprovalSettings,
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
    const reason = assertReason(command.reason);
    const now = this.clock.now();
    const today = LocalDate.fromDate(now, this.environment.timeZone);
    const effectiveFrom = this.assertFutureDate(command.effectiveFrom, today);

    const current = await this.currentValues(today);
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
      expiresAt: new Date(now.getTime() + this.settings.ttlHours * HOUR_MS),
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
    @Inject(BusinessParametersService) private readonly parameters: BusinessParametersService,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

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
    const approvers = PARAMETER_APPROVERS[definition.group];
    if (!props.roles.some((role) => approvers.includes(role))) {
      throw new ForbiddenError(
        `Decidir un parámetro de ${definition.group} exige ${approvers.join(' o ')}`,
      );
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

/** El historial de versiones de un parámetro y quién lo cambió (COPAYNI-140). */
@Injectable()
export class ListParameterVersionsUseCase {
  constructor(@Inject(PARAMETER_VERSIONS) private readonly versions: ParameterVersionsPort) {}

  execute(parameterKey: string): Promise<ParameterVersion[]> {
    if (!parameterDefinition(parameterKey)) {
      throw new NotFoundError(
        `${parameterKey} no es un parámetro de negocio`,
        'UNKNOWN_BUSINESS_PARAMETER',
      );
    }
    return this.versions.historyOf(parameterKey);
  }
}
