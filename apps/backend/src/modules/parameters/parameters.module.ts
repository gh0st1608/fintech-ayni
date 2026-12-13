import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { type AppConfigService } from '../../config/configuration';
import {
  BusinessParametersService,
  PARAMETER_ENVIRONMENT,
  type ParameterEnvironment,
} from './application/business-parameters.service';
import { STAFF_APPROVALS } from '../circles/application/ports/staff-approvals.port';
import { SqlStaffApprovals } from '../circles/infrastructure/persistence/typeorm/sql-staff-approvals';
import { PARAMETER_IMPACT } from './application/impact.port';
import { SLOT_PRICING_RESOLVER, SlotPricingResolver } from './application/slot-pricing-resolver';
import {
  SAVING_CATALOG_RESOLVER,
  SavingCatalogResolver,
} from './application/saving-catalog-resolver';
import {
  REFERRAL_SETTINGS_RESOLVER,
  ReferralSettingsResolver,
} from './application/referral-settings-resolver';
import {
  CIRCLE_TERMS_RESOLVER,
  CircleTermsResolver,
  CYCLE_SETTINGS_RESOLVER,
  CycleSettingsResolver,
} from './application/cycle-settings-resolver';
import {
  AGREEMENT_SETTINGS_RESOLVER,
  AgreementSettingsResolver,
} from './application/agreement-settings-resolver';
import { CURRENCIES_RESOLVER, CurrenciesResolver } from './application/currencies-resolver';
import {
  IDENTITY_SETTINGS_RESOLVER,
  IdentitySettingsResolver,
} from './application/identity-settings-resolver';
import {
  NOTIFICATION_SETTINGS_RESOLVER,
  NotificationSettingsResolver,
} from './application/notification-settings-resolver';
import {
  CIRCLE_ASSIGNMENT_RESOLVER,
  CircleAssignmentResolver,
  CIRCLE_INVITATION_SETTINGS_RESOLVER,
  CircleInvitationSettingsResolver,
  ORIGINATOR_SETTINGS_RESOLVER,
  OriginatorSettingsResolver,
  RECOMMENDATIONS_RESOLVER,
  RecommendationsResolver,
  TRUST_SETTINGS_RESOLVER,
  TrustSettingsResolver,
} from './application/circle-offer-resolvers';
import {
  GUARANTEE_FUND_SETTINGS_RESOLVER,
  GuaranteeFundSettingsResolver,
  STAFF_APPROVAL_SETTINGS_RESOLVER,
  StaffApprovalSettingsResolver,
} from './application/approval-settings-resolvers';
import { ListBusinessParametersUseCase } from './application/list-parameters.use-case';
import {
  DecideParameterChangeUseCase,
  ListParameterProposalsUseCase,
  ListParameterVersionsUseCase,
  ProposeParameterChangeUseCase,
} from './application/parameter-changes.use-cases';
import { BUSINESS_PARAMETERS, PARAMETER_VERSIONS } from './application/ports';
import { canonicalText } from './domain/canonical';
import { SqlParameterImpact } from './infrastructure/sql-parameter-impact';
import { SqlParameterVersionsRepository } from './infrastructure/sql-parameter-versions.repository';
import {
  AdminParameterProposalsController,
  AdminParametersController,
} from './presentation/admin-parameters.controller';

/**
 * Parámetros de negocio versionados (COPAYNI-129, fase 4 de `docs/backoffice-plan.md`).
 *
 * Mientras no haya versiones publicadas, cada lectura devuelve el valor del entorno: el módulo se
 * puede desplegar sin cambiar ningún comportamiento, que es el punto de COPAYNI-133.
 */
@Module({
  controllers: [AdminParametersController, AdminParameterProposalsController],
  providers: [
    { provide: PARAMETER_VERSIONS, useClass: SqlParameterVersionsRepository },
    {
      /**
       * El respaldo: la configuración ya validada al arrancar, en texto canónico.
       *
       * `canonical` lee del `ConfigService` sin tipar la clave porque el catálogo es dinámico por
       * naturaleza —son 57 claves y crecen—; el tipo lo declara el catálogo y lo comprueba el
       * servicio al convertir. Una lista o un mapa se devuelven con el mismo formato de coma que
       * tiene la variable de entorno, para que publicar una versión no cambie la gramática.
       */
      provide: PARAMETER_ENVIRONMENT,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): ParameterEnvironment => ({
        canonical: (key: string): string | undefined =>
          canonicalText((config as unknown as ConfigService).get(key)),
        timeZone: config.get('BUSINESS_TIME_ZONE', { infer: true }),
      }),
    },
    { provide: BUSINESS_PARAMETERS, useClass: BusinessParametersService },
    /*
     * Las reglas de precio vigentes (COPAYNI-133, paso 3). Vive aquí y no en `circles` porque
     * depende del puerto de parámetros; `circles` la consume importando este módulo.
     */
    { provide: SLOT_PRICING_RESOLVER, useClass: SlotPricingResolver },
    /*
     * El catálogo de ahorro y las reglas de referidos, por el mismo motivo y con la misma
     * frontera: lo que ya se congeló en una suscripción o en un referido no pasa por aquí.
     */
    { provide: SAVING_CATALOG_RESOLVER, useClass: SavingCatalogResolver },
    { provide: REFERRAL_SETTINGS_RESOLVER, useClass: ReferralSettingsResolver },
    /*
     * El grupo B del catálogo, el que el motor relee: la configuración del ciclo, la versión de
     * condiciones y el plazo de firma. Lo que una junta ya congeló no pasa por aquí.
     */
    { provide: CYCLE_SETTINGS_RESOLVER, useClass: CycleSettingsResolver },
    { provide: CIRCLE_TERMS_RESOLVER, useClass: CircleTermsResolver },
    { provide: AGREEMENT_SETTINGS_RESOLVER, useClass: AgreementSettingsResolver },
    /*
     * El grupo C, la puerta de entrada: solo gobierna lo que se une o se crea desde la vigencia.
     * Las reglas de verificación de identidad y la antelación de los recordatorios son seguras de
     * releer porque lo que ya se aceptó o ya se proyectó vive en su propia fila.
     */
    { provide: IDENTITY_SETTINGS_RESOLVER, useClass: IdentitySettingsResolver },
    { provide: NOTIFICATION_SETTINGS_RESOLVER, useClass: NotificationSettingsResolver },
    /*
     * Lo que se le ofrece a quien se une, y los dos umbrales de los rieles de aprobación. El
     * plazo de una propuesta lo resuelve el mismo puerto para las dos clases que comparten la
     * tabla: el fondo de garantía y los propios parámetros (COPAYNI-73 y 137).
     */
    { provide: CIRCLE_ASSIGNMENT_RESOLVER, useClass: CircleAssignmentResolver },
    { provide: CIRCLE_INVITATION_SETTINGS_RESOLVER, useClass: CircleInvitationSettingsResolver },
    { provide: TRUST_SETTINGS_RESOLVER, useClass: TrustSettingsResolver },
    { provide: RECOMMENDATIONS_RESOLVER, useClass: RecommendationsResolver },
    { provide: ORIGINATOR_SETTINGS_RESOLVER, useClass: OriginatorSettingsResolver },
    /*
     * Las monedas de operación y sus tipos de cambio (COPAYNI-167). Van con la puerta de entrada
     * porque es lo que deciden: en qué monedas se puede abrir una junta y a cuánto se convierte
     * una deuda. Nada en curso las consulta.
     */
    { provide: CURRENCIES_RESOLVER, useClass: CurrenciesResolver },
    { provide: STAFF_APPROVAL_SETTINGS_RESOLVER, useClass: StaffApprovalSettingsResolver },
    { provide: GUARANTEE_FUND_SETTINGS_RESOLVER, useClass: GuaranteeFundSettingsResolver },
    BusinessParametersService,
    ListBusinessParametersUseCase,
    { provide: PARAMETER_IMPACT, useClass: SqlParameterImpact },
    /*
     * El riel de doble aprobación, el mismo adaptador y la misma tabla que usa el fondo de
     * garantía (COPAYNI-73). Se provee aquí en lugar de importar `CirclesModule`: las dos clases
     * de propuesta comparten el almacenamiento, no el módulo, y acoplar los dos módulos por seis
     * líneas de fábrica sería peor. El filtro por acción impide que una vea las de la otra.
     */
    { provide: STAFF_APPROVALS, useClass: SqlStaffApprovals },
    ProposeParameterChangeUseCase,
    DecideParameterChangeUseCase,
    ListParameterProposalsUseCase,
    ListParameterVersionsUseCase,
  ],
  exports: [
    BUSINESS_PARAMETERS,
    PARAMETER_VERSIONS,
    SLOT_PRICING_RESOLVER,
    SAVING_CATALOG_RESOLVER,
    REFERRAL_SETTINGS_RESOLVER,
    CYCLE_SETTINGS_RESOLVER,
    CIRCLE_TERMS_RESOLVER,
    AGREEMENT_SETTINGS_RESOLVER,
    IDENTITY_SETTINGS_RESOLVER,
    NOTIFICATION_SETTINGS_RESOLVER,
    CIRCLE_ASSIGNMENT_RESOLVER,
    CIRCLE_INVITATION_SETTINGS_RESOLVER,
    TRUST_SETTINGS_RESOLVER,
    RECOMMENDATIONS_RESOLVER,
    ORIGINATOR_SETTINGS_RESOLVER,
    CURRENCIES_RESOLVER,
    STAFF_APPROVAL_SETTINGS_RESOLVER,
    GUARANTEE_FUND_SETTINGS_RESOLVER,
    BusinessParametersService,
  ],
})
export class ParametersModule {}
