import { Inject, Injectable } from '@nestjs/common';

import { type StaffApprovalSettings } from '../../circles/application/ports/staff-approvals.port';
import { type GuaranteeFundSettings } from '../../circles/application/use-cases/check-guarantee-fund.use-case';
import { BUSINESS_PARAMETERS, type BusinessParametersPort } from './ports';

export const STAFF_APPROVAL_SETTINGS_RESOLVER = Symbol('STAFF_APPROVAL_SETTINGS_RESOLVER');
export const GUARANTEE_FUND_SETTINGS_RESOLVER = Symbol('GUARANTEE_FUND_SETTINGS_RESOLVER');

export interface StaffApprovalSettingsResolverPort {
  /** Cuánto vive una propuesta sin decidir, vigente hoy. */
  current(): Promise<StaffApprovalSettings>;
}

export interface GuaranteeFundSettingsResolverPort {
  /** El mínimo que el fondo debe cubrir, vigente hoy. */
  current(): Promise<GuaranteeFundSettings>;
}

/**
 * El plazo de una propuesta del personal, **vigente** (COPAYNI-133, paso 3).
 *
 * Se aplica **al crear** la propuesta: el vencimiento queda en su fila de `staff_approvals`, así
 * que acortar o alargar el plazo alcanza a las que se abran después y no mueve el de ninguna que
 * esté esperando decisión. Eso es lo que lo hace seguro de releer, igual que el plazo de firma.
 *
 * Lo usan los dos rieles de doble aprobación que comparten la tabla: el del fondo de garantía
 * (COPAYNI-73) y el de los propios parámetros (COPAYNI-137). El segundo resuelve por este puerto su
 * propio plazo, que suena circular y no lo es: el resolutor lee la tabla de versiones, y la
 * propuesta de parámetros lee el resolutor. No hay ciclo, y tener una sola fuente evita que el
 * plazo de una clase de propuesta se separe del de la otra.
 */
@Injectable()
export class StaffApprovalSettingsResolver implements StaffApprovalSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<StaffApprovalSettings> {
    return { ttlHours: await this.parameters.integerOf('STAFF_APPROVAL_TTL_HOURS') };
  }
}

/**
 * El mínimo del fondo de garantía, **vigente**.
 *
 * No mueve dinero ni cambia nada guardado: solo decide a partir de cuándo se alerta al admin
 * general, y se recalcula en cada corrida de la tarea diaria y en cada consulta del back-office.
 * Subirlo alerta antes y bajarlo deja de alertar, con efecto en la lectura siguiente.
 */
@Injectable()
export class GuaranteeFundSettingsResolver implements GuaranteeFundSettingsResolverPort {
  constructor(@Inject(BUSINESS_PARAMETERS) private readonly parameters: BusinessParametersPort) {}

  async current(): Promise<GuaranteeFundSettings> {
    return {
      minInstallmentsPerCircle: await this.parameters.integerOf(
        'GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE',
      ),
    };
  }
}
