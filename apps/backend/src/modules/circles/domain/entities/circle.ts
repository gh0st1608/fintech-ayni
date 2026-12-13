import { ConflictError, DomainError } from '../../../../shared/errors/app-error';
import { type DelinquencyPolicy } from './circle-cycle';
import { SlotOutOfRangeError, type SlotPrice } from '../services/slot-pricing';
import { type CircleTerms } from '../value-objects/circle-terms';
import {
  type CircleReach,
  type CircleVisibility,
  DEFAULT_CIRCLE_VISIBILITY,
  isDiscoverable,
} from '../value-objects/circle-visibility';

export class SlotTakenError extends ConflictError {
  constructor() {
    super('SLOT_TAKEN', 'Ese turno ya fue tomado por otro miembro');
  }
}

export class AlreadyMemberError extends ConflictError {
  constructor() {
    super('ALREADY_MEMBER', 'Ya eres miembro de este círculo');
  }
}

export class IdempotencyKeyReusedError extends ConflictError {
  constructor() {
    super('IDEMPOTENCY_KEY_REUSED', 'La clave de idempotencia ya se usó con otros datos');
  }
}

export class CircleAlreadyStartedError extends ConflictError {
  constructor() {
    super('CIRCLE_ALREADY_STARTED', 'El círculo ya empezó: elige otro turno');
  }
}

export class InvalidCircleError extends DomainError {
  constructor(message: string) {
    super('INVALID_CIRCLE', message);
  }
}

export interface Membership {
  readonly userId: string;
  /** Slot reservado: 1 = cobra el primer mes. */
  readonly position: number;
  /** Clave que envía el cliente al unirse; reintentar con la misma no crea otra membresía. */
  readonly idempotencyKey: string;
  /**
   * Precio del slot congelado al unirse (COPAYNI-55).
   *
   * Opcional por historia, no por diseño: faltaba en las membresías anteriores a COPAYNI-55 y
   * entonces se recotizaban con las reglas vigentes. Desde COPAYNI-131 la columna es `NOT NULL` y
   * leer una membresía sin precio es un error (`MissingFrozenPriceError`), no un caso a resolver.
   */
  readonly price?: SlotPrice;
  /** Versión de los términos aceptada al unirse (COPAYNI-86); falta en las membresías anteriores. */
  readonly termsVersion?: string;
}

export interface JoinResult {
  membership: Membership;
  /** false si la unión ya existía con la misma clave (reintento). */
  created: boolean;
}

export type CircleStatus = 'open' | 'full';

/** Turnos que se pueden tomar en un círculo que ya empezó (COPAYNI-59). */
export interface RunningCircle {
  /**
   * Turnos vacantes: los de expulsados que todavía no cobraron (pending-scope §3.1, R17). Si la
   * vacante sigue abierta depende de la fecha (`vacancyJoinMonth`).
   */
  vacancies: readonly number[];
}

/**
 * Agregado de un Game'ya: sus condiciones y quién tiene cada slot. Garantiza que un slot
 * tiene un solo miembro, que un usuario tiene un solo slot y que unirse es idempotente.
 *
 * Valida contra el estado leído; la barrera ante solicitudes simultáneas es la inserción
 * atómica del repositorio (CircleRepositoryPort.addMembership).
 *
 * Un círculo que ya empezó solo admite miembros en los turnos vacantes de los expulsados
 * (COPAYNI-59). Las membresías son las de quienes siguen en el círculo.
 *
 * Fuera de este alcance (pending-scope R2): cómo se forman los círculos.
 */
export class Circle {
  private constructor(
    readonly id: string,
    readonly terms: CircleTerms,
    private readonly members: Membership[],
    /** `null` si el círculo todavía no empezó. */
    private runningState: RunningCircle | null,
    /**
     * Quién la originó, o `null` si no se sabe (COPAYNI-152).
     *
     * `null` tiene dos causas, y las dos son legítimas: una junta creada antes de registrarlo, y
     * una creada por el camino de compatibilidad, que no declara intención. No es el miembro del
     * turno 1: con `fill_oldest` ese turno lo toma quien lo eligió, no quien abrió la junta.
     */
    readonly originatedBy: string | null,
    /**
     * Quién puede llegar a esta junta sin que nadie la invite (COPAYNI-160).
     *
     * Vive en el agregado y no solo en la consulta porque es una condición de la junta, igual que
     * su pozo: quien la lee tiene que poder decir si es privada sin volver a preguntar. Lo que la
     * consulta aporta es la **exclusión**, que es otra cosa y por eso se comprueba por separado.
     */
    readonly visibility: CircleVisibility,
    /**
     * La morosidad que esta junta fijó al empezar a aportar (COPAYNI-130), o `null` si todavía no
     * la fijó.
     *
     * Vive aquí, y no solo en el ciclo, porque es lo que el pagaré tiene que declarar
     * (COPAYNI-165): quien toma una vacante de una junta en curso recibe la congelada, y el
     * documento que firma tiene que decir esa. Ponerla en el agregado hace que los dos caminos que
     * abren un pagaré —la unión y su reintento idempotente— la lean del mismo sitio, que es la
     * única forma de que el reintento no abra un documento distinto del original.
     */
    private readonly frozenDelinquency: DelinquencyPolicy | null,
  ) {}

  /** Abre una junta. `originatedBy` es quien la originó; `null` solo por compatibilidad. */
  static open(props: {
    id: string;
    terms: CircleTerms;
    originatedBy?: string | null;
    /** Pública si no se dice otra cosa: es lo que eran todas antes de COPAYNI-160. */
    visibility?: CircleVisibility;
  }): Circle {
    return Circle.restore({ ...props, memberships: [] });
  }

  /** Reconstruye un círculo guardado, verificando sus invariantes. */
  static restore(props: {
    id: string;
    terms: CircleTerms;
    memberships: readonly Membership[];
    running?: RunningCircle | null;
    originatedBy?: string | null;
    /** Visibilidad guardada; ausente en las filas anteriores a la columna, que son públicas. */
    visibility?: CircleVisibility;
    /** La morosidad que la junta fijó al empezar a aportar; ausente si no la fijó. */
    frozenDelinquency?: DelinquencyPolicy | null;
  }): Circle {
    const { id, terms, memberships } = props;
    const running = props.running ?? null;
    if (!id.trim()) throw new InvalidCircleError('El círculo necesita un id');
    const unique = (values: unknown[]): boolean => new Set(values).size === values.length;
    if (
      memberships.some(({ position }) => position < 1 || position > terms.months) ||
      !unique(memberships.map(({ position }) => position)) ||
      !unique(memberships.map(({ userId }) => userId)) ||
      !unique(memberships.map(({ idempotencyKey }) => idempotencyKey)) ||
      memberships.some(({ price }) => price && !Circle.fitsTerms(price, terms)) ||
      running?.vacancies.some(
        (position) =>
          position < 1 ||
          position > terms.months ||
          memberships.some((member) => member.position === position),
      )
    ) {
      throw new InvalidCircleError('Las membresías guardadas no son consistentes');
    }
    return new Circle(
      id,
      terms,
      memberships.map((membership) => ({ ...membership })),
      running && { vacancies: [...running.vacancies] },
      props.originatedBy ?? null,
      props.visibility ?? DEFAULT_CIRCLE_VISIBILITY,
      props.frozenDelinquency ?? null,
    );
  }

  /** Una cuota por mes, todo en la moneda del círculo. */
  private static fitsTerms(price: SlotPrice, terms: CircleTerms): boolean {
    const { fee, discount, adminFee, netPayout, installments, catchUp = [] } = price;
    return (
      installments.length === terms.months &&
      (catchUp.length === 0 || catchUp.length === terms.months) &&
      [fee, discount, adminFee, netPayout, ...installments, ...catchUp].every(
        (money) => money.currency === terms.currency,
      )
    );
  }

  /** `null` si el círculo todavía no empezó. */
  get running(): RunningCircle | null {
    return this.runningState && { vacancies: [...this.runningState.vacancies] };
  }

  get memberships(): readonly Membership[] {
    return this.members;
  }

  /** Un círculo en curso está `open` mientras tenga vacantes. */
  get status(): CircleStatus {
    if (this.runningState) return this.runningState.vacancies.length > 0 ? 'open' : 'full';
    return this.members.length === this.terms.months ? 'full' : 'open';
  }

  isRunning(): boolean {
    return this.runningState !== null;
  }

  /**
   * Si esta junta puede ofrecerse a quien no fue invitado (COPAYNI-160).
   *
   * El filtro que de verdad excluye vive en `joinable()`, en SQL: una junta privada no llega
   * siquiera a leerse. Esto existe para que los dobles de prueba y cualquier camino en memoria
   * decidan con **la misma lista blanca** que la consulta, y no con un `!== 'private'` suyo que
   * podría ser más permisivo y dejar las pruebas verdes sobre una exclusión que no existe.
   */
  isDiscoverable(): boolean {
    return isDiscoverable(this.visibility);
  }

  /**
   * La morosidad que **rige** a esta junta: la que congeló si la congeló, y si no la vigente que
   * se le pase (COPAYNI-165).
   *
   * Es la que el pagaré tiene que declarar, y por eso la decide el agregado y no cada caso de uso:
   * una junta que todavía no aporta se rige por la de hoy —puede arrancar con la que esté vigente
   * ese día—, y una que ya aporta por la suya, que ningún cambio posterior alcanza. Quien abre un
   * documento no tiene por qué saber en qué estado está la junta para preguntarlo bien.
   */
  delinquencyUnder(vigente: DelinquencyPolicy): DelinquencyPolicy {
    return this.frozenDelinquency ?? vigente;
  }

  isMember(userId: string): boolean {
    return this.members.some((member) => member.userId === userId);
  }

  /**
   * Si esta persona puede alcanzar la junta **nombrándola por su identificador** (COPAYNI-164).
   *
   * `isDiscoverable()` responde si la junta se ofrece sola; esta responde la otra pregunta, la de
   * quien ya tiene el id en la mano. Son distintas y las dos hacen falta: el filtro de
   * `joinable()` no interviene cuando el cliente nombra la junta, así que unirse por id y cotizar
   * sus puestos llegaban a una junta privada sin pasar por ninguna lista blanca.
   *
   * Una privada la alcanza solo quien ya está dentro. Quien no, recibe exactamente el mismo error
   * que si el identificador no existiera: distinguir «no existe» de «no es tuya» ya confirmaría
   * que esa junta existe, que es la mitad de lo que una junta familiar oculta.
   *
   * El invitado entra por el tercer camino (COPAYNI-162). Su invitación la comprueba la capa de
   * aplicación —el agregado no conoce la tabla de invitaciones— y lo que llega aquí es el
   * resultado de esa comprobación, nunca lo que pidió el cliente. Es un valor con nombre y no un
   * booleano porque `isReachableBy(id, true)` no dice en la llamada **por qué** se alcanza, y
   * esta es la frontera que separa a un invitado de un desconocido con el identificador.
   */
  isReachableBy(userId: string, reach: CircleReach = 'own'): boolean {
    return this.isDiscoverable() || this.isMember(userId) || reach === 'invited';
  }

  isTaken(position: number): boolean {
    return this.members.some((member) => member.position === position);
  }

  /** Los turnos libres; en un círculo en curso, sus vacantes. */
  availablePositions(): number[] {
    if (this.runningState) return [...this.runningState.vacancies].sort((a, b) => a - b);
    const taken = new Set(this.members.map(({ position }) => position));
    return Array.from({ length: this.terms.months }, (_, index) => index + 1).filter(
      (position) => !taken.has(position),
    );
  }

  join(request: Membership): JoinResult {
    const { userId, position, idempotencyKey, price, termsVersion } = request;
    const previous = this.members.find((member) => member.idempotencyKey === idempotencyKey);
    if (previous) {
      if (previous.userId !== userId || previous.position !== position) {
        throw new IdempotencyKeyReusedError();
      }
      return { membership: { ...previous }, created: false };
    }
    if (!Number.isInteger(position) || position < 1 || position > this.terms.months) {
      throw new SlotOutOfRangeError(this.terms.months);
    }
    if (this.members.some((member) => member.userId === userId)) throw new AlreadyMemberError();
    if (!this.availablePositions().includes(position)) throw new SlotTakenError();
    if (price && !Circle.fitsTerms(price, this.terms)) {
      throw new InvalidCircleError(
        'El precio del slot no corresponde a las condiciones del círculo',
      );
    }

    const membership: Membership = {
      userId,
      position,
      idempotencyKey,
      ...(price && { price }),
      ...(termsVersion && { termsVersion }),
    };
    this.members.push(membership);
    if (this.runningState) {
      this.runningState = {
        vacancies: this.runningState.vacancies.filter((vacancy) => vacancy !== position),
      };
    }
    return { membership: { ...membership }, created: true };
  }
}
