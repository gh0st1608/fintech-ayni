import { Inject, Injectable, Logger } from '@nestjs/common';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { CLOCK, type ClockPort } from '../../../../shared/application/ports/clock.port';
import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { NotFoundError } from '../../../../shared/errors/app-error';
import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  type CircleAssignmentResolverPort,
  TRUST_SETTINGS_RESOLVER,
  type TrustSettingsResolverPort,
} from '../../../parameters/application/circle-offer-resolvers';
import {
  SLOT_PRICING_RESOLVER,
  type SlotPricingResolverPort,
} from '../../../parameters/application/slot-pricing-resolver';
import { type Circle } from '../../domain/entities/circle';
import {
  type CircleInvitation,
  InvitationNotUsableError,
} from '../../domain/entities/circle-invitation';
import { assertSupportedByClient } from '../../domain/services/client-capability';
import { slotRestriction } from '../../domain/services/trust-policy';
import { regularSlots } from '../../domain/services/vacancy';
import { Cadence } from '../../domain/value-objects/cadence';
import { InvitationCode } from '../../domain/value-objects/invitation-code';
import { CIRCLE_INVITATIONS, type CircleInvitationsPort } from '../ports/circle-invitations.port';
import { CIRCLE_REPOSITORY, type CircleRepositoryPort } from '../ports/circle-repository.port';
import { JOIN_ELIGIBILITY, type JoinEligibilityPort } from '../ports/join-eligibility.port';
import { MEMBER_HISTORY, type MemberHistoryPort } from '../ports/member-history.port';
import { type AvailableSlotsResult } from './get-available-slots.use-case';
import { type JoinCircleResult, JoinCircleUseCase } from './join-circle.use-case';
import { trustProfileOf } from './trust';

/**
 * Lo que la pantalla de una invitación tiene que dibujar (COPAYNI-162, D17 maquetas 4a y 4b).
 *
 * Un solo campo con ocho valores, y no varias banderas, porque son excluyentes y la pantalla
 * dibuja **una** cosa: o las condiciones, o el motivo por el que no hay nada que decidir. Con
 * banderas independientes existirían combinaciones sin sentido —anulada y llena a la vez— y la
 * app tendría que inventarse una prioridad entre ellas, que es justo la decisión que no le toca.
 *
 * - `open`: sirve y se puede entrar. Es el único estado con condiciones.
 * - `already_member`: ya estás dentro de esa junta, porque usaste esta invitación o porque
 *   entraste por otro camino. No es un error: la pantalla ofrece abrir la junta.
 * - `already_used`, `revoked`, `declined`, `expired`: los cuatro motivos de la invitación. Los
 *   mismos nombres que `INVITATION_BLOCKERS`, para que añadir uno allí no compile aquí.
 * - `already_started`: la junta arrancó. Una invitación vence el día del arranque, así que este
 *   estado solo se ve **ese** día: la invitación todavía sirve y ya no hay dónde entrar.
 * - `full`: nadie la anuló y nadie la usó, pero los turnos se agotaron. Es el estado que cumple
 *   el criterio de «no se me mete en otra junta ni se crea ninguna»: aquí no se empareja nada.
 */
export const INVITATION_PREVIEW_STATES = [
  'open',
  'already_member',
  'already_used',
  'revoked',
  'declined',
  'expired',
  'already_started',
  'full',
] as const;

export type InvitationPreviewState = (typeof INVITATION_PREVIEW_STATES)[number];

export interface InvitationPreview {
  state: InvitationPreviewState;
  /** La junta en la que ya estás, cuando el estado es `already_member`; `null` si no. */
  memberOfCircleId: string | null;
  /**
   * Las condiciones reales de la junta, solo con `open`.
   *
   * Es la **misma** forma que responde `GET /v1/circles/slots`, y no una propia: lo que hay que
   * mostrar antes de aceptar es exactamente lo que se muestra antes de unirse —el pozo, la
   * duración, la cadencia, y por cada turno su cuota, su fecha de cobro y si la regla de
   * confianza lo permite—, y dos formas distintas de lo mismo serían dos sitios donde una
   * cambiara sin la otra. `match` es siempre `exact`: la invitación nombra su junta, no se
   * empareja ninguna.
   */
  offer: AvailableSlotsResult | null;
}

/** La invitación de ese código, o el error de que no hay ninguna. */
async function invitationOf(
  invitations: CircleInvitationsPort,
  code: string,
): Promise<CircleInvitation> {
  const invitation = await invitations.byCode(InvitationCode.parse(code));
  if (!invitation) {
    throw new NotFoundError('No se encontró la invitación', 'INVITATION_NOT_FOUND');
  }
  return invitation;
}

/**
 * La junta de una invitación.
 *
 * La clave ajena borra las invitaciones con su junta, así que no debería faltar nunca; si falta,
 * no hay condiciones que mostrar ni junta a la que entrar, y eso es un 404 y no una pantalla
 * vacía.
 */
async function circleOf(
  circles: CircleRepositoryPort,
  invitation: CircleInvitation,
): Promise<Circle> {
  const circle = await circles.findById(invitation.circleId);
  if (!circle) throw new NotFoundError('No se encontró la junta', 'CIRCLE_NOT_FOUND');
  return circle;
}

/**
 * Las condiciones de la junta a la que te invitaron, antes de aceptar (COPAYNI-162).
 *
 * **No consume nada y no escribe nada.** Mirar una invitación tiene que poder hacerse dos veces,
 * porque entre mirarla y decidir hay una persona pensando, y porque el criterio de la historia
 * promete que la invitación sigue válida al volver de verificar la identidad.
 *
 * Es también la única lectura por la que una junta privada se deja ver por quien no es miembro.
 * Lo que la abre no es el identificador —ese sigue dando `CIRCLE_NOT_FOUND` (COPAYNI-164)— sino
 * la invitación: existe, es de esa junta y todavía servía. Por eso los cuatro motivos de
 * invitación inservible se responden **sin** condiciones: quien invitó anuló ese enlace
 * precisamente para cerrarle la puerta a esa persona, y enseñarle el pozo y la duración después
 * de anularlo sería dejarla entreabierta.
 */
@Injectable()
export class PreviewCircleInvitationUseCase {
  constructor(
    @Inject(CIRCLE_INVITATIONS) private readonly invitations: CircleInvitationsPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER) private readonly assignment: CircleAssignmentResolverPort,
    @Inject(SLOT_PRICING_RESOLVER) private readonly pricing: SlotPricingResolverPort,
    @Inject(JOIN_ELIGIBILITY) private readonly eligibility: JoinEligibilityPort,
    @Inject(MEMBER_HISTORY) private readonly history: MemberHistoryPort,
    @Inject(TRUST_SETTINGS_RESOLVER) private readonly trust: TrustSettingsResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(query: {
    code: string;
    principal: Principal;
    /** Cadencias que el cliente declara soportar (COPAYNI-115); solo la mensual si no declara. */
    supported?: readonly Cadence[];
  }): Promise<InvitationPreview> {
    const { userId } = query.principal;
    const [invitation, { timeZone }] = await Promise.all([
      invitationOf(this.invitations, query.code),
      this.assignment.current(),
    ]);
    const today = LocalDate.fromDate(this.clock.now(), timeZone);
    const circle = await circleOf(this.circles, invitation);

    /*
     * Ya estás dentro, antes que cualquier motivo. Va primero porque es lo que le pasa a quien
     * vuelve a abrir el enlace que ya usó, que es el caso más frecuente de todos: para él la
     * invitación está «usada», y decírselo así —con la palabra que se reserva para el enlace que
     * gastó otro— le haría creer que se quedó fuera de la junta en la que está.
     */
    if (circle.isMember(userId) || invitation.wasAcceptedBy(userId)) {
      return { state: 'already_member', memberOfCircleId: circle.id, offer: null };
    }
    const blocker = invitation.blockerOn(today);
    if (blocker) return { state: blocker, memberOfCircleId: null, offer: null };
    /*
     * La junta arrancó. Solo ocurre el día del arranque —antes la invitación sirve, después está
     * vencida—, y aun así hay que decirlo: ese día las cuotas que se mostrarían ya no son las que
     * se pagarían, y el camino de la unión lo rechazaría con otro error, más tarde y peor.
     */
    if (circle.isRunning() || !circle.terms.startsOn.isAfter(today)) {
      return { state: 'already_started', memberOfCircleId: null, offer: null };
    }
    if (circle.availablePositions().length === 0) {
      return { state: 'full', memberOfCircleId: null, offer: null };
    }
    // La misma puerta que las otras dos lecturas de turnos: una app que no sabe dibujar esta
    // frecuencia enseñaría cifras y fechas equivocadas sobre dinero real (COPAYNI-115).
    assertSupportedByClient(circle.terms.cadence, query.supported ?? [Cadence.default]);

    const [pricing, profile, trust] = await Promise.all([
      this.pricing.current(),
      trustProfileOf(userId, this.eligibility, this.history),
      this.trust.current(),
    ]);
    return {
      state: 'open',
      memberOfCircleId: null,
      offer: {
        circleId: circle.id,
        terms: circle.terms,
        match: 'exact',
        requestedPayout: null,
        slots: regularSlots(circle, pricing).map((slot) => ({
          ...slot,
          /*
           * Con la visibilidad de **la junta**, que es la privada (COPAYNI-168). Es lo que hace
           * que el invitado no vea `income_required` en los turnos intermedios: dentro de una
           * junta privada ese comprobante no se pide, y pedirlo aquí dejaría a la familia de
           * cuentas nuevas con un solo turno tomable entre todos.
           */
          restriction: slotRestriction(slot.type, profile, trust, circle.visibility),
        })),
      },
    };
  }
}

/**
 * Entra a la junta con la invitación que te enviaron (COPAYNI-162).
 *
 * **Reutiliza la unión de siempre**, con su precio congelado, su pagaré y su idempotencia: entrar
 * por invitación no es otra forma de ser miembro, es la misma con otra puerta. Lo único que la
 * invitación aporta es el derecho a nombrar una junta privada que no se puede descubrir; las
 * reglas del producto siguen aplicándose enteras, y eso es deliberado: la identidad verificada,
 * el límite mensual y la regla del tipo de turno no las exime nadie por estar invitado.
 *
 * El orden es **consumir y después unirse**, y no al revés. Consumir primero es lo que impide que
 * un enlace reenviado meta a dos personas: la escritura condicional deja pasar a una sola, y la
 * que pierde lo sabe antes de que se le haya unido a nada. El riesgo del orden contrario es peor
 * que el de este: si la unión falla, aquí se suelta la invitación y vuelve a servir —que es lo
 * que promete el criterio de volver de verificar la identidad—, mientras que unirse primero
 * dejaría la invitación reutilizable en cuanto un fallo impidiera marcarla, y con ella a un
 * desconocido más dentro de una junta familiar.
 */
@Injectable()
export class AcceptCircleInvitationUseCase {
  private readonly logger = new Logger('Circles');

  constructor(
    @Inject(CIRCLE_INVITATIONS) private readonly invitations: CircleInvitationsPort,
    @Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER) private readonly assignment: CircleAssignmentResolverPort,
    @Inject(JoinCircleUseCase) private readonly joinCircle: JoinCircleUseCase,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: {
    code: string;
    principal: Principal;
    position: number;
    idempotencyKey: string;
    termsVersion: string;
    /** Cadencias que el cliente declara soportar (COPAYNI-115); solo la mensual si no declara. */
    supported?: readonly Cadence[];
  }): Promise<JoinCircleResult> {
    const { userId } = command.principal;
    const [invitation, { timeZone }] = await Promise.all([
      invitationOf(this.invitations, command.code),
      this.assignment.current(),
    ]);
    const now = this.clock.now();
    const today = LocalDate.fromDate(now, timeZone);
    /*
     * El reintento de quien ya la consumió no vuelve a consumirla ni se rechaza. Es la misma
     * llamada que se cortó a medias —la red se cayó después de escribir—, y contestarle
     * «already_used» le diría que otro entró con su invitación. Lo que decide si entra dos veces
     * no es esto, es la unión: con la misma clave de idempotencia responde la que ya hizo, y con
     * otra recibe `ALREADY_MEMBER`.
     */
    const mine = invitation.wasAcceptedBy(userId);
    const blocker = invitation.blockerOn(today);
    if (blocker && !mine) throw new InvitationNotUsableError(blocker);

    const circle = await circleOf(this.circles, invitation);
    if (!mine) {
      const consumed = await this.invitations.accept(invitation.id, userId, now);
      /*
       * La perdió: entre leerla y escribirla, alguien la usó. Es el reenvío que llegó a dos
       * personas a la vez, y se cuenta porque es la medida de si la pregunta D17-3 —atar la
       * aceptación a un teléfono— hace falta de verdad.
       */
      if (!consumed) {
        this.logger.warn({ event: 'circle.invitation_race_lost', userId, circleId: circle.id });
        throw new InvitationNotUsableError('already_used');
      }
    }

    try {
      return await this.joinCircle.execute(
        {
          userId,
          circleId: circle.id,
          intent: 'join',
          /*
           * Las condiciones son las de **la junta**, no unas que el invitado pueda pedir. No las
           * conoce —acaba de recibir un código— y si pudiera mandarlas, mandar otras sería la
           * forma de entrar a una junta distinta de la que le invitaron.
           */
          payoutAmount: circle.terms.payout.amount,
          currency: circle.terms.payout.currency,
          months: circle.terms.turns,
          cadence: circle.terms.cadence.id,
          supportedCadences: command.supported?.map(({ id }) => id),
          position: command.position,
          idempotencyKey: command.idempotencyKey,
          termsVersion: command.termsVersion,
        },
        // Lo que abre la junta privada, y lo único que lo hace: la invitación ya comprobada.
        'invited',
      );
    } catch (error) {
      /*
       * Devuelve la invitación a pendiente. Falla por lo que el criterio de la historia
       * contempla: no tiene la identidad verificada, la cuota no le cabe en el límite mensual,
       * otro tomó el turno entre que lo vio y lo eligió. En los tres casos tiene que poder
       * volver, y una invitación consumida por una unión que no ocurrió no es una invitación
       * usada: es una perdida.
       */
      if (!mine) await this.invitations.releaseAcceptance(invitation.id, userId);
      throw error;
    }
  }
}

/**
 * Rechaza la invitación que te enviaron (COPAYNI-162).
 *
 * Deja de servir y quien invitó lo ve, con el nombre que él mismo escribió y la fecha. **No se
 * guarda quién rechazó**: el criterio de la historia es que rechazar no deje nada registrado
 * contra quien rechaza, y ese registro sería exactamente una fila que dice «esta persona dijo
 * no». Quien invitó no la necesita, porque ya sabe a quién mandó cada enlace.
 *
 * **Hueco conocido, el mismo que aceptar:** quien tenga el código puede rechazar, y una
 * invitación reenviada la puede rechazar la persona equivocada. Es la cara barata de D17-3 —la
 * cara cara es que se la quede y entre— y se recupera emitiendo otra, que nada limita.
 */
@Injectable()
export class DeclineCircleInvitationUseCase {
  constructor(
    @Inject(CIRCLE_INVITATIONS) private readonly invitations: CircleInvitationsPort,
    @Inject(CIRCLE_ASSIGNMENT_RESOLVER) private readonly assignment: CircleAssignmentResolverPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(command: { code: string; principal: Principal }): Promise<void> {
    const [invitation, { timeZone }] = await Promise.all([
      invitationOf(this.invitations, command.code),
      this.assignment.current(),
    ]);
    const now = this.clock.now();
    /*
     * El agregado decide si se puede y da el motivo exacto; la escritura condicional decide si se
     * pudo. Las dos hacen falta, igual que al anular: entre leer y escribir, el invitado puede
     * haber aceptado desde otro teléfono.
     */
    invitation.decline(now, LocalDate.fromDate(now, timeZone));
    const declined = await this.invitations.decline(invitation.id, now);
    if (!declined) throw new InvitationNotUsableError('already_used');
  }
}
