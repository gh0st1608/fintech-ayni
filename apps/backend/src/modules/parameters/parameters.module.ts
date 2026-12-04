import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { type AppConfigService } from '../../config/configuration';
import {
  BusinessParametersService,
  PARAMETER_ENVIRONMENT,
  type ParameterEnvironment,
} from './application/business-parameters.service';
import {
  STAFF_APPROVAL_SETTINGS,
  STAFF_APPROVALS,
  type StaffApprovalSettings,
} from '../circles/application/ports/staff-approvals.port';
import { SqlStaffApprovals } from '../circles/infrastructure/persistence/typeorm/sql-staff-approvals';
import { PARAMETER_IMPACT } from './application/impact.port';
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
       * naturaleza —son 53 claves y crecen—; el tipo lo declara el catálogo y lo comprueba el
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
    {
      provide: STAFF_APPROVAL_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): StaffApprovalSettings => ({
        ttlHours: config.get('STAFF_APPROVAL_TTL_HOURS', { infer: true }),
      }),
    },
    ProposeParameterChangeUseCase,
    DecideParameterChangeUseCase,
    ListParameterProposalsUseCase,
    ListParameterVersionsUseCase,
  ],
  exports: [BUSINESS_PARAMETERS, PARAMETER_VERSIONS, BusinessParametersService],
})
export class ParametersModule {}
