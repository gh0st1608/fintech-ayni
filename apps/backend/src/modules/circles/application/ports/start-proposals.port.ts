import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type StartDecision } from '../../domain/services/start-approval';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { type CircleVisibility } from '../../domain/value-objects/circle-visibility';

export const CIRCLE_START_PROPOSALS = Symbol('CIRCLE_START_PROPOSALS');

/** Propuesta de reducir un círculo, vista por uno de sus miembros (COPAYNI-62). */
export interface MemberStartProposal {
  circleId: string;
  /** Ronda vigente: cambia cada vez que alguien sale y se proponen condiciones nuevas. */
  round: number;
  current: CircleTerms;
  proposed: CircleTerms;
  /** Su turno en el círculo reducido. */
  position: number;
  /**
   * La visibilidad de la junta, para volver a resolver la regla de confianza al aceptar
   * (COPAYNI-168).
   *
   * Viaja en la proyección en lugar de cargar el agregado en el camino de la aceptación: la
   * propuesta ya se arma con una consulta sobre `circles`, así que es una columna más y no una
   * consulta más. Y hace falta porque aceptar una reducción **es** volver a tomar un turno: el
   * círculo reducido reparte los tipos de otra forma, y quien aceptara sin esto sería medido con
   * la vara de los desconocidos dentro de la junta de su familia.
   */
  visibility: CircleVisibility;
  respondBy: LocalDate;
  decision: StartDecision | null;
}

export interface CircleStartProposalsPort {
  listFor(userId: string): Promise<MemberStartProposal[]>;
  /**
   * Guarda la respuesta con el círculo bloqueado, para no cruzarse con la tarea diaria. Una
   * propuesta que se resolvió mientras tanto se rechaza con `START_PROPOSAL_NOT_FOUND`; una que
   * pasó a otra ronda, con `START_PROPOSAL_CHANGED`.
   */
  respond(circleId: string, userId: string, decision: StartDecision, round: number): Promise<void>;
}
