import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { type AppConfigService } from '../../config/configuration';
import {
  BusinessParametersService,
  PARAMETER_ENVIRONMENT,
  type ParameterEnvironment,
} from './application/business-parameters.service';
import { BUSINESS_PARAMETERS, PARAMETER_VERSIONS } from './application/ports';
import { canonicalText } from './domain/canonical';
import { SqlParameterVersionsRepository } from './infrastructure/sql-parameter-versions.repository';

/**
 * Parámetros de negocio versionados (COPAYNI-129, fase 4 de `docs/backoffice-plan.md`).
 *
 * Mientras no haya versiones publicadas, cada lectura devuelve el valor del entorno: el módulo se
 * puede desplegar sin cambiar ningún comportamiento, que es el punto de COPAYNI-133.
 */
@Module({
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
  ],
  exports: [BUSINESS_PARAMETERS, PARAMETER_VERSIONS, BusinessParametersService],
})
export class ParametersModule {}
