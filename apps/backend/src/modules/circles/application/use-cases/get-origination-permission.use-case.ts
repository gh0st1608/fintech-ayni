import { Inject, Injectable } from '@nestjs/common';

import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
  ORIGINATOR_SETTINGS_RESOLVER,
  type OriginatorSettingsResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import {
  type OriginatorGap,
  originatorGap,
  type OriginatorRestriction,
} from '../../domain/services/originator-policy';
import {
  CIRCLE_VISIBILITIES,
  type CircleVisibility,
} from '../../domain/value-objects/circle-visibility';
import { MEMBER_HISTORY, type MemberHistoryPort } from '../ports/member-history.port';
import {
  CYCLE_SETTINGS_RESOLVER,
  type CycleSettingsResolverPort,
} from '../../../parameters/application/cycle-settings-resolver';

import { originatorProfileOf } from './originator';

/** Si esa clase de junta se puede abrir hoy, y qué falta si no (COPAYNI-154). */
export interface OriginationPermission {
  allowed: boolean;
  /** El primer requisito que no se cumple, o `null` si se cumplen todos. */
  reason: OriginatorRestriction | null;
  /** El umbral que pide la regla; `null` cuando no falta nada. */
  required: number | null;
  /** Lo que la persona tiene hoy, en la misma unidad; `null` cuando no falta nada. */
  current: number | null;
}

/**
 * El permiso de cada visibilidad, siempre las dos.
 *
 * Las dos y no «la que se pida»: el caso que la épica existe para habilitar es justamente el de
 * quien puede abrir una privada y todavía no una pública (COPAYNI-163), y eso no se puede decir
 * con una sola respuesta. Preguntarlo dos veces costaría dos lecturas del mismo historial.
 */
export type OriginationPermissionsView = Record<CircleVisibility, OriginationPermission>;

const permissionOf = (gap: OriginatorGap | null): OriginationPermission =>
  gap === null
    ? { allowed: true, reason: null, required: null, current: null }
    : { allowed: false, ...gap };

/**
 * Si la persona puede abrir una junta y qué le falta para poder hacerlo (COPAYNI-154).
 *
 * Responde **antes** de que empiece el flujo lo mismo que respondería el 422 al confirmarlo. Sin
 * esto, la única forma de enterarse es elegir monto, duración y turno y recibir el rechazo al
 * final, que es el recorrido que el ticket existe para evitar; es el mismo patrón que
 * `SLOT_NOT_ALLOWED` estableció para los turnos (COPAYNI-60).
 *
 * Va en su propia petición y no dentro de `join-config` a propósito: el perfil son tres lecturas
 * del historial de la persona —cuotas, juntas terminadas y expulsiones— y `join-config` lo abre
 * todo el mundo, también quien solo va a unirse a una junta que ya existe. Cobrarle esas consultas
 * a ese camino sería pagar en la pantalla de todos por un dato que solo usa el botón de crear.
 *
 * Lo que **no** responde, y es deliberado: la mora activa. Es otra puerta —`MEMBER_BLOCKED`, en
 * `assertNotBlocked`— que cierra las dos visibilidades antes que esta, y vive en el módulo de
 * deudas con su propio importe y su propio camino de pago. Quien deba dinero puede recibir aquí
 * `allowed: true` y un conflicto al confirmar: es la limitación conocida de esta respuesta y está
 * escrita en `docs/api/circles.md`.
 */
@Injectable()
export class GetOriginationPermissionUseCase {
  constructor(
    @Inject(MEMBER_HISTORY) private readonly history: MemberHistoryPort,
    @Inject(ORIGINATOR_SETTINGS_RESOLVER)
    private readonly originator: OriginatorSettingsResolverPort,
    /*
     * La morosidad vigente decide qué cuota cuenta como pagada a tiempo, y la zona horaria decide
     * cuál es «hoy» para la racha: las mismas dos lecturas que hace el camino que abre la junta
     * (COPAYNI-133). Si aquí se resolvieran de otra forma, la respuesta prometería un permiso que
     * el confirmar negaría.
     */
    @Inject(CYCLE_SETTINGS_RESOLVER) private readonly cycleSettings: CycleSettingsResolverPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER)
    private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(principal: Principal): Promise<OriginationPermissionsView> {
    const [settings, originator, assignment] = await Promise.all([
      this.cycleSettings.current(),
      this.originator.current(),
      this.assignment.current(),
    ]);
    const today = LocalDate.fromDate(this.clock.now(), assignment.timeZone);
    const profile = await originatorProfileOf(principal.userId, this.history, settings, today);
    /*
     * Recorre `CIRCLE_VISIBILITIES` en lugar de nombrar las dos: el día que haya una tercera, la
     * respuesta la incluye sola. Nombrarlas aquí dejaría una visibilidad que la app no puede
     * consultar y que, por tanto, solo se descubriría al recibir el rechazo.
     */
    return Object.fromEntries(
      CIRCLE_VISIBILITIES.map((visibility) => [
        visibility,
        permissionOf(originatorGap(profile, originator, visibility)),
      ]),
    ) as OriginationPermissionsView;
  }
}
