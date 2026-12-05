import { Inject, Injectable } from '@nestjs/common';

import { type AgreementSettings } from '../../agreements/application/ports';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const AGREEMENT_SETTINGS_RESOLVER = Symbol('AGREEMENT_SETTINGS_RESOLVER');

export interface AgreementSettingsResolverPort {
  /** El plazo de firma vigente hoy. */
  current(): Promise<AgreementSettings>;
}

/**
 * El plazo para firmar, **vigente** (COPAYNI-133, grupo B).
 *
 * Se aplica al abrir el documento: el vencimiento queda en su fila, así que acortar o alargar el
 * plazo alcanza a los documentos que se abran después y no mueve el de nadie que ya esté esperando
 * su firma. Eso es lo que lo hace seguro de releer.
 */
@Injectable()
export class AgreementSettingsResolver implements AgreementSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<AgreementSettings> {
    return {
      signatureTtlHours: await this.parameters.integerOf('AGREEMENT_SIGNATURE_TTL_HOURS'),
    };
  }
}
