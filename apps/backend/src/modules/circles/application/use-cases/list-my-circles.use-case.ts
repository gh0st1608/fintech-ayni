import { Inject, Injectable } from '@nestjs/common';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { type SlotQuote, quoteOf } from '../../domain/services/slot-pricing';
import { type CircleTerms } from '../../domain/value-objects/circle-terms';
import { type CircleVisibility } from '../../domain/value-objects/circle-visibility';
import {
  CIRCLE_REPOSITORY,
  type CircleRepositoryPort,
  type MembershipStatus,
} from '../ports/circle-repository.port';

export const MY_CIRCLES_PAGE_SIZE = 20;

export interface MyCircle {
  circleId: string;
  status: MembershipStatus;
  terms: CircleTerms;
  /** Precio del slot del usuario: cuotas, Admin Fees y mes de cobro. */
  quote: SlotQuote;
  joinedAt: Date;
  /** Expulsado por impago (COPAYNI-57): se lista con los finalizados. */
  expelled: boolean;
  /** Pública o privada (COPAYNI-160): la app distingue la junta a la que me invitaron. */
  visibility: CircleVisibility;
}

export interface MyCirclesPage {
  items: MyCircle[];
  nextCursor: string | null;
}

/**
 * Mis círculos activos o finalizados (COPAYNI-26), de la unión más reciente a la más antigua.
 * Un círculo terminó cuando su ciclo pagó el último payout (COPAYNI-56); uno que todavía no
 * empezó está activo. Una membresía expulsada por impago (COPAYNI-57) se lista con los
 * finalizados.
 *
 * El precio es el congelado al unirse (COPAYNI-55); las membresías anteriores se cotizan con las
 * reglas vigentes.
 */
@Injectable()
export class ListMyCirclesUseCase {
  constructor(@Inject(CIRCLE_REPOSITORY) private readonly circles: CircleRepositoryPort) {}

  async execute(
    principal: Principal,
    query: { status: MembershipStatus; cursor: string | null; limit?: number },
  ): Promise<MyCirclesPage> {
    const page = await this.circles.listMemberships({
      userId: principal.userId,
      status: query.status,
      limit: query.limit ?? MY_CIRCLES_PAGE_SIZE,
      cursor: query.cursor,
    });
    return {
      items: page.items.map(
        ({ circleId, terms, position, price, joinedAt, expelled, visibility }) => ({
          circleId,
          status: query.status,
          terms,
          quote: quoteOf(terms, position, price),
          joinedAt,
          expelled,
          visibility,
        }),
      ),
      nextCursor: page.nextCursor,
    };
  }
}
