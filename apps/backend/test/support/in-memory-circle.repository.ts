import {
  type CircleRepositoryPort,
  IdempotencyKeyExistsError,
  InvalidCursorError,
  type JoinableCircleCriteria,
  type MembershipPage,
  type MembershipsQuery,
  type OpenCirclesCriteria,
  type BasketGuard,
  type OriginatedCirclesCriteria,
} from '@src/modules/circles/application/ports/circle-repository.port';
import {
  AlreadyMemberError,
  Circle,
  type Membership,
  type RunningCircle,
  SlotTakenError,
} from '@src/modules/circles/domain/entities/circle';
import { type DelinquencyPolicy } from '@src/modules/circles/domain/entities/circle-cycle';
import { assertBasketRoom } from '@src/modules/circles/domain/services/basket-limit';
import { payoutWindow, withinWindow } from '@src/modules/circles/domain/services/circle-matching';
import { type CircleTerms } from '@src/modules/circles/domain/value-objects/circle-terms';
import { type CircleVisibility } from '@src/modules/circles/domain/value-objects/circle-visibility';

/** Cede el turno al event loop, como una consulta real: así se intercalan las solicitudes. */
const roundTrip = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Doble de prueba con la semántica que exige el puerto: lecturas que pueden quedar viejas e
 * inserción atómica con unicidad por slot, usuario y clave (los índices únicos de PostgreSQL).
 */
export class InMemoryCircleRepository implements CircleRepositoryPort {
  private readonly circles = new Map<
    string,
    {
      terms: CircleTerms;
      memberships: Membership[];
      running?: RunningCircle | null;
      /** Quién la originó (COPAYNI-152); se guarda para poder comprobar que se registra. */
      originatedBy?: string | null;
      /** Pública o privada (COPAYNI-160); sin ella, `Circle.restore` la hace pública. */
      visibility?: CircleVisibility;
      /** La morosidad que la junta fijó al empezar a aportar (COPAYNI-130), si la fijó. */
      frozenDelinquency?: DelinquencyPolicy | null;
    }
  >();
  /** Círculos cuyo ciclo terminó (COPAYNI-56). */
  private readonly finished = new Set<string>();
  /** `círculo:usuario` de las membresías expulsadas por impago. */
  private readonly expelled = new Set<string>();
  /** Orden de alta de las membresías, que hace de fecha de unión. */
  private readonly joins: { circleId: string; userId: string; joinedAt: Date }[] = [];

  add(circle: Circle): void {
    this.circles.set(circle.id, {
      terms: circle.terms,
      memberships: [...circle.memberships],
      running: circle.running,
      originatedBy: circle.originatedBy,
      visibility: circle.visibility,
    });
    for (const { userId } of circle.memberships) this.recordJoin(circle.id, userId);
  }

  /**
   * Congela la morosidad de una junta, como lo hace la primera corrida del motor (COPAYNI-130).
   *
   * Va aparte de `add` y no como propiedad del `Circle` que se siembra porque así funciona de
   * verdad: estas columnas no las escribe nunca el repositorio de círculos, las escribe el del
   * ciclo con `COALESCE`. Sembrarla por el otro camino dejaría pasar un caso de uso que creyera
   * poder fijarla al unirse.
   */
  freeze(circleId: string, policy: DelinquencyPolicy): void {
    const stored = this.circles.get(circleId);
    if (stored) stored.frozenDelinquency = policy;
  }

  private recordJoin(circleId: string, userId: string): void {
    this.joins.push({
      circleId,
      userId,
      joinedAt: new Date(Date.UTC(2026, 0, 1, 0, this.joins.length)),
    });
  }

  /** Mismo orden que PostgreSQL (la más reciente primero); el cursor es la posición en la lista. */
  async listMemberships(query: MembershipsQuery): Promise<MembershipPage> {
    await roundTrip();
    const offset = query.cursor === null ? 0 : Number(query.cursor);
    if (!Number.isInteger(offset) || offset < 0) throw new InvalidCursorError();
    const matching = [...this.joins]
      .reverse()
      .filter(({ userId }) => userId === query.userId)
      .map(({ circleId, joinedAt }) => {
        const stored = this.circles.get(circleId)!;
        const member = stored.memberships.find(({ userId }) => userId === query.userId)!;
        const { position, price } = member;
        const expelled = this.expelled.has(`${circleId}:${query.userId}`);
        return {
          circleId,
          terms: stored.terms,
          position,
          ...(price && { price }),
          joinedAt,
          expelled,
          visibility: Circle.restore({ id: circleId, ...stored }).visibility,
        };
      })
      .filter(
        ({ circleId, expelled }) =>
          (this.finished.has(circleId) || expelled) === (query.status === 'finished'),
      );
    const items = matching.slice(offset, offset + query.limit);
    const next = offset + query.limit;
    return { items, nextCursor: next < matching.length ? String(next) : null };
  }

  async findById(id: string): Promise<Circle | null> {
    await roundTrip();
    const stored = this.circles.get(id);
    return stored ? Circle.restore({ id, ...stored }) : null;
  }

  async findByMembershipKey(userId: string, idempotencyKey: string): Promise<Circle | null> {
    await roundTrip();
    for (const [id, stored] of this.circles) {
      if (
        stored.memberships.some(
          (member) => member.userId === userId && member.idempotencyKey === idempotencyKey,
        )
      ) {
        return Circle.restore({ id, ...stored });
      }
    }
    return null;
  }

  /**
   * Mismo criterio que el adaptador de PostgreSQL; el orden de alta es el de inserción.
   *
   * Y el mismo orden (COPAYNI-155): no se devuelve la primera candidata que aparece, sino la de
   * pozo más parecido al pedido, con la antigüedad como desempate. Devolver la primera haría
   * pasar las pruebas de unidad con un doble más permisivo que la consulta real, que es
   * justamente lo que un doble no debe hacer.
   */
  async findNearestJoinable(criteria: JoinableCircleCriteria): Promise<Circle | null> {
    await roundTrip();
    const window = payoutWindow(criteria.payout, criteria.payoutToleranceBps ?? 0);
    // El desempate por antigüedad sale del recorrido: `Map` itera en orden de inserción y solo
    // se reemplaza con una distancia **estrictamente** menor, así que empata la primera dada de alta.
    let best: { circle: Circle; distance: number } | null = null;
    for (const [id, stored] of this.circles) {
      const circle = Circle.restore({ id, ...stored });
      const { terms } = circle;
      if (
        withinWindow(terms.payout, window) &&
        terms.months === criteria.months &&
        // La cadencia es parte de la clave, como en PostgreSQL (COPAYNI-114).
        terms.cadence.equals(criteria.cadence) &&
        !circle.isRunning() &&
        terms.startsOn.isAfter(criteria.startsAfter) &&
        circle.status === 'open' &&
        !circle.isMember(criteria.userId) &&
        // La misma lista blanca que la consulta (COPAYNI-160): este es el camino que une a
        // desconocidos sin que nadie elija la junta, así que una privada aquí sería el fallo
        // más grave de la épica.
        circle.isDiscoverable()
      ) {
        const distance = Math.abs(terms.payout.amount - criteria.payout.amount);
        if (!best || distance < best.distance) best = { circle, distance };
      }
    }
    return best?.circle ?? null;
  }

  /**
   * Mismo criterio que el adaptador de PostgreSQL (COPAYNI-156): las que esa persona originó y
   * siguen bloqueando esa cesta exacta —ni arrancadas, ni llenas, ni por encima del umbral de
   * desbordamiento—.
   */
  async countOpenOriginated(criteria: OriginatedCirclesCriteria): Promise<number> {
    await roundTrip();
    return this.blockingBaskets(criteria).length;
  }

  private blockingBaskets(criteria: OriginatedCirclesCriteria): Circle[] {
    const overflow = criteria.overflowFillBps ?? 10_000;
    const blocking: Circle[] = [];
    for (const [id, stored] of this.circles) {
      const circle = Circle.restore({ id, ...stored });
      const { terms } = circle;
      if (
        circle.originatedBy === criteria.userId &&
        terms.payout.equals(criteria.payout) &&
        terms.months === criteria.months &&
        terms.cadence.equals(criteria.cadence) &&
        !circle.isRunning() &&
        terms.startsOn.isAfter(criteria.startsAfter) &&
        circle.status === 'open' &&
        // Una junta que ya alcanzó el umbral va a arrancar igual: deja de bloquear la cesta.
        circle.memberships.length * 10_000 < terms.months * overflow &&
        // Las privadas no consumen el tope por cesta (COPAYNI-160).
        circle.isDiscoverable()
      ) {
        blocking.push(circle);
      }
    }
    return blocking;
  }

  async listJoinable(criteria: OpenCirclesCriteria): Promise<Circle[]> {
    await roundTrip();
    const offset = criteria.offset ?? 0;
    const cadences = criteria.cadences;
    return [...this.circles]
      .map(([id, stored]) => Circle.restore({ id, ...stored }))
      .filter(
        (circle) =>
          (circle.isRunning() || circle.terms.startsOn.isAfter(criteria.startsAfter)) &&
          circle.status === 'open' &&
          !circle.isMember(criteria.userId) &&
          // Las juntas privadas no se recomiendan (COPAYNI-160), con la lista blanca del dominio.
          circle.isDiscoverable() &&
          // Honra las dos ayudas del criterio (COPAYNI-147). `offset` no es opcional de hecho:
          // quien pagina con un doble que lo ignora recibe la misma página una y otra vez.
          (cadences === undefined ||
            cadences.length === 0 ||
            cadences.includes(circle.terms.cadence.id)),
      )
      .slice(offset, offset + criteria.limit);
  }

  async addMembership(circleId: string, membership: Membership): Promise<void> {
    await roundTrip();
    // Sin await entre la comprobación y la inserción: es atómico, como una transacción.
    const stored = this.circles.get(circleId);
    if (!stored) throw new Error('Círculo inexistente');
    const { memberships } = stored;
    if (
      memberships.some(({ idempotencyKey }) => idempotencyKey === membership.idempotencyKey) ||
      this.usedKey(membership)
    ) {
      throw new IdempotencyKeyExistsError();
    }
    if (memberships.some(({ position }) => position === membership.position)) {
      throw new SlotTakenError();
    }
    if (memberships.some(({ userId }) => userId === membership.userId)) {
      throw new AlreadyMemberError();
    }
    memberships.push({ ...membership });
    if (stored.running) {
      stored.running = {
        vacancies: stored.running.vacancies.filter((position) => position !== membership.position),
      };
    }
    this.recordJoin(circleId, membership.userId);
  }

  /**
   * Con `guard`, el tope de cesta se vuelve a comprobar al escribir (COPAYNI-156). Aquí no hay
   * concurrencia que serializar —el doble es de un solo hilo—, así que lo que esta comprobación
   * sostiene es la otra mitad del contrato: que la barrera final existe y rechaza, para que una
   * prueba que la espere no pase solo porque el doble la ignora.
   */
  async create(circle: Circle, guard?: BasketGuard): Promise<void> {
    await roundTrip();
    if (circle.memberships.some((membership) => this.usedKey(membership))) {
      throw new IdempotencyKeyExistsError();
    }
    if (guard) assertBasketRoom(this.blockingBaskets(guard.criteria).length, guard.limit);
    this.add(circle);
  }

  /** Libera el turno de una membresía sin firmar (COPAYNI-89); no toca un círculo en curso. */
  async removeMembership(circleId: string, userId: string): Promise<boolean> {
    await roundTrip();
    const stored = this.circles.get(circleId);
    if (!stored || stored.running) return false;
    const index = stored.memberships.findIndex((member) => member.userId === userId);
    if (index === -1) return false;
    stored.memberships.splice(index, 1);
    return true;
  }

  /** Índice único (usuario, clave) en todos los círculos. */
  private usedKey({ userId, idempotencyKey }: Membership): boolean {
    return [...this.circles.values()].some(({ memberships }) =>
      memberships.some(
        (member) => member.userId === userId && member.idempotencyKey === idempotencyKey,
      ),
    );
  }

  /** Marca el ciclo del círculo como terminado. */
  finish(circleId: string): void {
    this.finished.add(circleId);
  }

  expel(circleId: string, userId: string): void {
    this.expelled.add(`${circleId}:${userId}`);
  }

  get size(): number {
    return this.circles.size;
  }

  membershipsOf(circleId: string): Membership[] {
    return [...(this.circles.get(circleId)?.memberships ?? [])];
  }

  /** Quién originó la junta, o `null` si no se registró (COPAYNI-152). */
  originatorOf(circleId: string): string | null {
    return this.circles.get(circleId)?.originatedBy ?? null;
  }

  /**
   * Con qué visibilidad quedó guardada la junta (COPAYNI-163).
   *
   * Lo que se guarda es lo que el agregado resolvió, no lo que el comando trajo: `insertCircle`
   * escribe `circle.visibility` siempre, así que una junta que no declaró nada queda `public` y la
   * columna no es nula nunca. Vale la pena poder comprobarlo desde fuera: una junta abierta con el
   * perfil ligero de la privada y guardada pública acabaría en el emparejamiento automático.
   */
  visibilityOf(circleId: string): CircleVisibility | undefined {
    return this.circles.get(circleId)?.visibility;
  }
}
