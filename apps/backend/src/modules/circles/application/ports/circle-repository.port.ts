import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Money } from '../../../../shared/domain/value-objects/money';
import { ValidationError } from '../../../../shared/errors/app-error';
import { type Circle, type Membership } from '../../domain/entities/circle';
import { type SlotPrice } from '../../domain/services/slot-pricing';
import { type Cadence } from '../../domain/value-objects/cadence';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { type CircleVisibility } from '../../domain/value-objects/circle-visibility';

export const CIRCLE_REPOSITORY = Symbol('CIRCLE_REPOSITORY');

/**
 * Ya existe una membresía con esa clave de idempotencia (otra solicitud con la misma clave
 * ganó la carrera). No es un error para el cliente: el caso de uso relee y responde con ella.
 */
export class IdempotencyKeyExistsError extends Error {
  constructor() {
    super('Ya existe una membresía con esa clave de idempotencia');
  }
}

/** Círculos a los que un usuario todavía puede unirse con esas condiciones. */
export interface JoinableCircleCriteria {
  payout: Money;
  months: number;
  /**
   * Cadencia pedida (COPAYNI-114). Forma parte de la clave de emparejamiento: sin ella, quien
   * pide una junta mensual podría acabar en una semanal que coincide en todo lo demás y pagar
   * cuatro veces más a menudo de lo que aceptó.
   */
  cadence: Cadence;
  /**
   * Solo círculos que arrancan después de esta fecha: en uno ya iniciado, el primer cobro pasó.
   * Es una fecha y no un mes (COPAYNI-114): una junta semanal puede arrancar la semana que viene,
   * dentro del mes en curso, y sigue admitiendo miembros.
   */
  startsAfter: LocalDate;
  /** Excluye los círculos donde el usuario ya es miembro (un slot por usuario). */
  userId: string;
  /**
   * Margen sobre el pozo, en puntos básicos, para aceptar una junta que no coincide al céntimo
   * (COPAYNI-155). Ausente o cero exige coincidencia exacta, que es el comportamiento anterior.
   *
   * Solo ensancha el pozo: turnos, cadencia y moneda siguen siendo exactos. La franja la calcula
   * `payoutWindow`, en el dominio, para que la consulta y las pruebas compartan una sola
   * definición de «cercano».
   */
  payoutToleranceBps?: number;
}

/**
 * Juntas de una cesta que la persona **originó** y siguen abiertas (COPAYNI-156).
 *
 * La cesta es la misma clave del emparejamiento —pozo con su moneda, turnos y cadencia— sin la
 * fecha de arranque, que aquí solo decide qué cuenta como «abierta».
 */
export interface OriginatedCirclesCriteria {
  payout: Money;
  months: number;
  cadence: Cadence;
  /** Solo las que todavía no arrancaron: su primer cobro es posterior a esta fecha. */
  startsAfter: LocalDate;
  /** Quien las originó (`circles.originated_by`), no quien es miembro. */
  userId: string;
  /**
   * Llenado a partir del cual una junta abierta **deja de bloquear** la cesta, en puntos básicos
   * sobre sus turnos (COPAYNI-156). Ausente o `10000` cuenta toda junta que no esté llena, que es
   * el comportamiento anterior al umbral.
   *
   * Existe para que el tope no convierta una cesta activa en una cola bloqueada: cuando la junta
   * está casi completa va a arrancar de todos modos, así que abrir la siguiente ya no divide la
   * demanda. En `0` ninguna junta bloquea y el tope queda inerte.
   */
  overflowFillBps?: number;
}

/**
 * El tope de cesta comprobado **dentro de la transacción que escribe** (COPAYNI-156).
 *
 * Comprobar antes y escribir después deja pasar dos peticiones simultáneas: las dos leen cero
 * juntas abiertas y las dos crean la suya. Con esto el conteo ocurre bajo el mismo cerrojo que la
 * inserción, así que la segunda ve la primera. La comprobación temprana del caso de uso no sobra:
 * contesta antes de cotizar y de abrir un pagaré, y esta es la barrera final, igual que la
 * unicidad de la membresía lo es frente a la lectura que la validó.
 */
export interface BasketGuard {
  criteria: OriginatedCirclesCriteria;
  /** Cero es sin tope: ni siquiera se cuenta. */
  limit: number;
}

/** Círculos recomendados (COPAYNI-25): los que admiten al usuario, sin filtrar condiciones. */
export interface OpenCirclesCriteria {
  /** Igual que en el emparejamiento: una fecha, no un mes (COPAYNI-114). */
  startsAfter: LocalDate;
  userId: string;
  limit: number;
  /**
   * Desde qué fila leer, para recorrer en páginas (COPAYNI-147). Sin esto, `limit` decidía **qué
   * se ve** y no solo cuánto se lee: los filtros de condiciones corren después, en memoria, así
   * que una junta compatible más nueva que la ventana no llegaba a evaluarse nunca.
   */
  offset?: number;
  /**
   * Las cadencias que se van a aceptar, por su `id`. Es el único filtro de condiciones que se
   * puede expresar en SQL sin reproducir aritmética del dominio, y es el que más ventana ahorra:
   * un cliente que solo dibuja la mensual no gasta sus filas en semanales que va a descartar.
   *
   * Opcional porque es una **ayuda**, no la garantía: quien consume sigue filtrando en memoria,
   * que es donde vive la regla completa.
   */
  cadences?: readonly string[];
}

export type MembershipStatus = 'active' | 'finished';

/** Mis círculos (COPAYNI-26): las membresías del usuario, de la más reciente a la más antigua. */
export interface MembershipsQuery {
  userId: string;
  /**
   * `finished`: el ciclo del círculo terminó (COPAYNI-56) o el usuario fue expulsado (COPAYNI-57);
   * los demás están activos.
   */
  status: MembershipStatus;
  limit: number;
  /** Cursor opaco de la página anterior (`nextCursor`), o `null` para la primera. */
  cursor: string | null;
}

export interface MemberCircle {
  circleId: string;
  terms: CircleTerms;
  position: number;
  /** Precio congelado al unirse; falta en las membresías anteriores a COPAYNI-55. */
  price?: SlotPrice;
  joinedAt: Date;
  /** El usuario fue expulsado por impago (COPAYNI-57). */
  expelled: boolean;
  /**
   * Pública o privada (COPAYNI-160). Aquí sí viaja —y no en las recomendaciones— porque es la
   * lista de **mis** juntas: el miembro ya está dentro y la app tiene que poder distinguir la
   * junta a la que lo invitaron de una del pool. En las recomendaciones sería constante.
   */
  visibility: CircleVisibility;
}

export interface MembershipPage {
  items: MemberCircle[];
  /** `null` si no hay más páginas. */
  nextCursor: string | null;
}

/** El cursor no lo generó este repositorio o está dañado. */
export class InvalidCursorError extends ValidationError {
  constructor() {
    super('El cursor no es válido', { cursor: 'invalid' });
  }
}

export interface CircleRepositoryPort {
  /** Rechaza un cursor ajeno con InvalidCursorError. */
  listMemberships(query: MembershipsQuery): Promise<MembershipPage>;
  findById(id: string): Promise<Circle | null>;
  /** El círculo donde el usuario se unió con esa clave de idempotencia, o `null`. */
  findByMembershipKey(userId: string, idempotencyKey: string): Promise<Circle | null>;
  /**
   * La junta **más cercana** al pozo pedido que cumple los criterios y no está llena, o `null`.
   *
   * Cercanía primero y antigüedad después (COPAYNI-155): entre dos juntas dentro del margen gana
   * la de pozo más parecido al pedido, y entre dos igual de parecidas gana la más antigua, que es
   * la que antes arranca. Con `payoutToleranceBps` ausente o cero la franja se cierra sobre el
   * pozo exacto y el resultado es el mismo que daba `findOldestJoinable`, su nombre anterior.
   *
   * Nunca empareja con una junta privada (COPAYNI-160), aunque cumpla las condiciones al
   * céntimo: es el camino que une a desconocidos sin que nadie elija la junta.
   */
  findNearestJoinable(criteria: JoinableCircleCriteria): Promise<Circle | null>;
  /**
   * Hasta `limit` círculos que admiten al usuario, del más antiguo al más nuevo.
   *
   * Nunca devuelve una junta privada (COPAYNI-160), igual que `findNearestJoinable`: los dos
   * caminos de descubrimiento comparten el filtro, y quien implemente este puerto tiene que
   * excluirlas también, o la exclusión depende del adaptador.
   */
  listJoinable(criteria: OpenCirclesCriteria): Promise<Circle[]>;
  /**
   * Cuántas juntas de esa cesta originó el usuario y siguen abiertas: ni arrancadas ni llenas
   * (COPAYNI-156).
   *
   * Cuenta por `originated_by`, que es el único sitio donde consta quién abrió una junta: con
   * `fill_oldest` el turno 1 lo toma quien lo eligió, así que el primer miembro no lo dice. Las
   * juntas anteriores a COPAYNI-152 y las del camino de compatibilidad tienen `NULL` ahí y no
   * cuentan para nadie, que es lo correcto: nadie declaró haberlas abierto.
   *
   * Las privadas no cuentan (COPAYNI-160): el tope protege la densidad del pool público, y una
   * junta privada no está en ese pool.
   */
  countOpenOriginated(criteria: OriginatedCirclesCriteria): Promise<number>;
  /**
   * Inserta la membresía de forma atómica. El círculo se validó con una lectura que pudo
   * quedar vieja, así que el almacenamiento es la barrera final, con unicidad por
   * (círculo, slot), (círculo, usuario) y (círculo, clave). En PostgreSQL (COPAYNI-12) son
   * índices únicos: solo chocan las solicitudes que compiten por lo mismo.
   *
   * Si otra solicitud ganó, rechaza con SlotTakenError, AlreadyMemberError o
   * IdempotencyKeyExistsError. La clave también es única por usuario en todos sus círculos.
   */
  addMembership(circleId: string, membership: Membership): Promise<void>;
  /**
   * Guarda un círculo nuevo con sus membresías en una sola transacción. Si el usuario ya usó la
   * clave (el mismo pedido llegó dos veces), rechaza con IdempotencyKeyExistsError y no queda
   * ningún círculo a medias.
   *
   * Con `guard`, el tope de cesta se vuelve a comprobar bajo cerrojo antes de insertar y rechaza
   * con `OpenCircleLimitError` sin dejar nada escrito (COPAYNI-156). Se pasa solo al abrir una
   * junta: quien se une a una que ya existe no crea ninguna.
   */
  create(circle: Circle, guard?: BasketGuard): Promise<void>;
  /**
   * Quita la membresía del usuario en ese círculo y libera su turno (COPAYNI-89): lo usa el
   * vencimiento del plazo de firma. Devuelve `false` si ya no estaba. No toca un círculo en
   * curso: solo se libera lo que todavía no empezó a cobrar.
   */
  removeMembership(circleId: string, userId: string): Promise<boolean>;
}
