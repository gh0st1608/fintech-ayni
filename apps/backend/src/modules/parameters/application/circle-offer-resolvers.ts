import { Inject, Injectable } from '@nestjs/common';

import { type CircleAssignmentSettings } from '../../circles/application/use-cases/assignment-settings';
import { type RecommendationSettings } from '../../circles/application/use-cases/list-recommended-circles.use-case';
import { Cadence } from '../../circles/domain/value-objects/cadence';
import { type OriginatorSettings } from '../../circles/domain/services/originator-policy';
import { type TrustSettings } from '../../circles/domain/services/trust-policy';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const CIRCLE_ASSIGNMENT_RESOLVER = Symbol('CIRCLE_ASSIGNMENT_RESOLVER');
export const TRUST_SETTINGS_RESOLVER = Symbol('TRUST_SETTINGS_RESOLVER');
export const RECOMMENDATIONS_RESOLVER = Symbol('RECOMMENDATIONS_RESOLVER');
export const ORIGINATOR_SETTINGS_RESOLVER = Symbol('ORIGINATOR_SETTINGS_RESOLVER');

export interface CircleAssignmentResolverPort {
  /** La regla de asignación vigente hoy. */
  current(): Promise<CircleAssignmentSettings>;
}

export interface TrustSettingsResolverPort {
  /** La regla de confianza por tipo de turno vigente hoy. */
  current(): Promise<TrustSettings>;
}

export interface RecommendationsResolverPort {
  /** El tope de juntas recomendadas vigente hoy. */
  current(): Promise<RecommendationSettings>;
}

export interface OriginatorSettingsResolverPort {
  /** El perfil que habilita a originar, vigente hoy. */
  current(): Promise<OriginatorSettings>;
}

/**
 * Lo que se le ofrece a quien se va a unir, **vigente** (COPAYNI-133, paso 3).
 *
 * Los tres paquetes de este archivo son puerta de entrada en el sentido estricto del catálogo:
 * deciden qué junta se ofrece, qué turno puede tomar la persona y cuántas recomendaciones ve. Nada
 * en curso los consulta —una junta abierta lleva sus condiciones en `circles` y una membresía su
 * precio congelado—, así que publicarlos cambia la oferta a partir de la vigencia y no toca a
 * nadie que ya aceptó. Antes se construían al arrancar, de modo que abrir una cadencia o mover el
 * umbral de confianza no se notaba hasta el despliegue siguiente.
 *
 * `timeZone` viene del mismo paquete aunque no se pueda publicar: su definición es
 * `editable: false` —cambiarla movería toda fecha ya calculada—, así que el puerto siempre
 * devuelve el valor del entorno y resolverla aquí no cambia nada. Está por uniformidad, como en
 * `CycleSettingsResolver`: el consumidor recibe el paquete entero de una sola fuente.
 */
@Injectable()
export class CircleAssignmentResolver implements CircleAssignmentResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<CircleAssignmentSettings> {
    const [
      strategy,
      cadences,
      startOffsetMonths,
      minJoinWindowDays,
      matchPayoutToleranceBps,
      originationMode,
      maxOpenOriginatedPerBasket,
      overflowFillBps,
      timeZone,
    ] = await Promise.all([
      this.parameters.valueOf('CIRCLE_ASSIGNMENT_STRATEGY'),
      this.parameters.listOf('CIRCLE_CADENCES_ENABLED'),
      this.parameters.integerOf('CIRCLE_START_OFFSET_MONTHS'),
      this.parameters.integerOf('CIRCLE_MIN_JOIN_WINDOW_DAYS'),
      this.parameters.integerOf('CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS'),
      this.parameters.valueOf('CIRCLE_ORIGINATION_MODE'),
      this.parameters.integerOf('CIRCLE_ORIGINATE_MAX_OPEN_PER_BASKET'),
      this.parameters.integerOf('CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS'),
      this.parameters.valueOf('BUSINESS_TIME_ZONE'),
    ]);
    return {
      // El catálogo declara las dos únicas estrategias y la validación de entorno las impone, la
      // misma que vuelve a correr antes de publicar una propuesta (COPAYNI-135).
      strategy: strategy === 'always_new' ? 'always_new' : 'fill_oldest',
      cadences: cadences.map((id) => Cadence.parse(id)),
      startOffsetMonths,
      minJoinWindowDays,
      matchPayoutToleranceBps,
      // El catálogo declara los dos únicos modos y la validación de entorno los impone, igual
      // que con la estrategia: cualquier otro texto se comporta como el modo de siempre.
      originationMode: originationMode === 'queue' ? 'queue' : 'immediate',
      maxOpenOriginatedPerBasket,
      overflowFillBps,
      timeZone,
    };
  }
}

/**
 * El umbral de confianza **vigente**, uno por visibilidad desde COPAYNI-168. Gobierna qué turno
 * puede tomar alguien al unirse, y lo que ya tomó queda en su membresía: subirlo no revoca ningún
 * turno concedido.
 *
 * El comprobante de ingresos se guarda como `required | not_required` y no como booleano, igual
 * que `JOIN_IDENTITY_CHECK`: en el back-office un `true` no dice de qué se está hablando. La
 * conversión a booleano ocurre aquí y no en el dominio, que es donde debe hablarse de la regla y
 * no del formato en que se guardó.
 */
@Injectable()
export class TrustSettingsResolver implements TrustSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<TrustSettings> {
    const [publicFastest, privateFastest, publicIncome, privateIncome] = await Promise.all([
      this.parameters.integerOf('TRUST_FASTEST_MIN_COMPLETED_CIRCLES'),
      this.parameters.integerOf('TRUST_PRIVATE_FASTEST_MIN_COMPLETED_CIRCLES'),
      this.parameters.valueOf('TRUST_INCOME_CHECK'),
      this.parameters.valueOf('TRUST_PRIVATE_INCOME_CHECK'),
    ]);
    return {
      fastestMinCompletedCircles: { public: publicFastest, private: privateFastest },
      /*
       * Cualquier texto que no sea `not_required` **exige** el comprobante. Es el signo seguro del
       * respaldo: la validación de entorno impone la lista cerrada y vuelve a correr antes de
       * publicar una versión (COPAYNI-135), así que llegar aquí con otra cosa significa que algo
       * se saltó las dos puertas, y en ese caso pedir el comprobante es el fallo barato. Con
       * `=== 'required'` el mismo descuido abriría el turno intermedio a cualquiera.
       */
      lowestFeesRequiresIncome: {
        public: publicIncome !== 'not_required',
        private: privateIncome !== 'not_required',
      },
    };
  }
}

/** El tope de juntas recomendadas **vigente**: solo recorta una lista que se arma en la petición. */
@Injectable()
export class RecommendationsResolver implements RecommendationsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<RecommendationSettings> {
    return { limit: await this.parameters.integerOf('RECOMMENDED_CIRCLES_LIMIT') };
  }
}

/**
 * El perfil que habilita a **originar** una junta, vigente (COPAYNI-153), uno por visibilidad
 * desde COPAYNI-163, con la conducta que las dos comparten.
 *
 * Puerta de entrada en el sentido estricto: se comprueba al abrir una junta y nada en curso lo
 * consulta. Subir el umbral no cierra ninguna junta ya abierta ni revoca la de nadie —lo que se
 * originó está originado—; solo decide quién puede abrir la siguiente.
 *
 * Las cuatro lecturas van juntas porque el perfil es uno: resolver una de las claves en otro
 * momento dejaría la puerta decidiendo con dos fotos distintas del catálogo si alguien publica
 * una vigencia entre las dos.
 */
@Injectable()
export class OriginatorSettingsResolver implements OriginatorSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<OriginatorSettings> {
    const [minPaidInstallments, publicCircles, privateCircles, maxExpulsions] = await Promise.all([
      this.parameters.integerOf('ORIGINATE_MIN_PAID_INSTALLMENTS'),
      this.parameters.integerOf('ORIGINATE_MIN_COMPLETED_CIRCLES'),
      this.parameters.integerOf('ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES'),
      this.parameters.integerOf('ORIGINATE_MAX_EXPULSIONS'),
    ]);
    return {
      minPaidInstallments,
      minCompletedCircles: { public: publicCircles, private: privateCircles },
      maxExpulsions,
    };
  }
}

export const CIRCLE_INVITATION_SETTINGS_RESOLVER = Symbol('CIRCLE_INVITATION_SETTINGS_RESOLVER');

export interface CircleInvitationSettings {
  /**
   * Base del enlace que se comparte al invitar a una junta privada (COPAYNI-161).
   *
   * Es un parámetro y no una constante porque el enlace que funciona hoy —el esquema propio de
   * la app— no es el que va a funcionar mañana: cuando exista el dominio de los enlaces
   * universales (D17-4, COPAYNI-12), cambiar la base no debería requerir desplegar. Es distinta
   * de la de referidos: aquella invita a la aplicación, esta a una junta concreta, y el día que
   * una se mueva la otra no tiene por qué moverse con ella.
   */
  readonly linkBaseUrl: string;
}

export interface CircleInvitationSettingsResolverPort {
  current(): Promise<CircleInvitationSettings>;
}

/** La base del enlace de invitación **vigente**. */
@Injectable()
export class CircleInvitationSettingsResolver implements CircleInvitationSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<CircleInvitationSettings> {
    return { linkBaseUrl: await this.parameters.valueOf('CIRCLE_INVITE_LINK_BASE_URL') };
  }
}
