import { Inject, Injectable } from '@nestjs/common';

import { CLOCK, type ClockPort } from '../../../shared/application/ports/clock.port';
import { Period } from '../../../shared/domain/value-objects/period';
import {
  SAVING_CATALOG_RESOLVER,
  type SavingCatalogResolverPort,
} from '../../parameters/application/saving-catalog-resolver';
import { type SavingPlan, type SavingQuote } from '../domain/saving-catalog';

export const SAVING_CATALOG = Symbol('SAVING_CATALOG');
export const SAVING_SETTINGS = Symbol('SAVING_SETTINGS');

export interface SavingSettings {
  timeZone: string;
  /** Un plan empieza este número de meses después del mes actual (como un círculo nuevo). */
  startOffsetMonths: number;
}

/** `GET /v1/savings/plans` (COPAYNI-32). */
@Injectable()
export class ListSavingPlansUseCase {
  constructor(
    /*
     * El catálogo **vigente**, no el del arranque (COPAYNI-133): publicar un plan o cambiar el
     * cashback tiene que notarse aquí desde su vigencia, porque esto es lo que se le ofrece a
     * quien todavía no se suscribió.
     */
    @Inject(SAVING_CATALOG_RESOLVER) private readonly catalogs: SavingCatalogResolverPort,
  ) {}

  /** Los planes y las duraciones de una sola resolución: la pantalla muestra las dos cosas. */
  async execute(): Promise<{ plans: SavingPlan[]; durations: number[] }> {
    const catalog = await this.catalogs.current();
    return { plans: catalog.plans(), durations: catalog.durations };
  }
}

/** `GET /v1/savings/plans/:id/quote?months=` (COPAYNI-33): cuotas, fechas y cashback. */
@Injectable()
export class QuoteSavingPlanUseCase {
  constructor(
    @Inject(SAVING_CATALOG_RESOLVER) private readonly catalogs: SavingCatalogResolverPort,
    @Inject(SAVING_SETTINGS) private readonly settings: SavingSettings,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async execute(planId: string, months: number): Promise<SavingQuote> {
    const startsOn = Period.fromDate(this.clock.now(), this.settings.timeZone).addMonths(
      this.settings.startOffsetMonths,
    );
    return (await this.catalogs.current()).quote(planId, months, startsOn);
  }
}
