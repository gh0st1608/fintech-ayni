import { Inject, Injectable, Logger } from '@nestjs/common';

import { type Principal } from '../../../../shared/application/ports/access-token-verifier.port';
import { Money } from '../../../../shared/domain/value-objects/money';
import { ConflictError, DomainError, NotFoundError } from '../../../../shared/errors/app-error';
import { ReferralCode } from '../../domain/referral-code';
import {
  REFERRAL_SETTINGS_RESOLVER,
  type ReferralSettingsResolverPort,
} from '../../../parameters/application/referral-settings-resolver';
import {
  type InviteePage,
  REFERRALS,
  type ReferralRepositoryPort,
} from '../ports/referral-repository.port';

export interface MyReferral {
  code: string;
  link: string;
  reward: Money;
}

/** `GET /v1/me/referral` (COPAYNI-51): el código, el enlace y el beneficio. */
@Injectable()
export class GetMyReferralUseCase {
  constructor(
    @Inject(REFERRALS) private readonly referrals: ReferralRepositoryPort,
    @Inject(REFERRAL_SETTINGS_RESOLVER) private readonly rules: ReferralSettingsResolverPort,
  ) {}

  async execute(principal: Principal): Promise<MyReferral> {
    // El beneficio **vigente** (COPAYNI-133): es lo que recibiría quien use el enlace hoy, así
    // que mostrar el del arranque le prometería un importe que ya no rige.
    const [code, { linkBaseUrl, reward }] = await Promise.all([
      this.referrals.codeOf(principal.userId),
      this.rules.current(),
    ]);
    return { code, link: `${linkBaseUrl}?code=${code}`, reward };
  }
}

export interface ReferralSummary {
  earned: Money;
  redeemed: Money;
  /** Ganado menos canjeado: se descuenta solo en la próxima cuota (COPAYNI-53). */
  balance: Money;
  invitees: InviteePage;
}

/** `GET /v1/me/referrals` (COPAYNI-52): saldo e invitados. */
@Injectable()
export class GetReferralSummaryUseCase {
  constructor(
    @Inject(REFERRALS) private readonly referrals: ReferralRepositoryPort,
    @Inject(REFERRAL_SETTINGS_RESOLVER) private readonly rules: ReferralSettingsResolverPort,
  ) {}

  async execute(
    principal: Principal,
    query: { limit?: number; cursor: string | null },
  ): Promise<ReferralSummary> {
    const { reward, maxRewardedInvites } = await this.rules.current();
    const { currency } = reward;
    const [totals, invitees] = await Promise.all([
      this.referrals.totalsOf(principal.userId, maxRewardedInvites),
      this.referrals.inviteesOf(principal.userId, query.limit ?? 20, query.cursor),
    ]);
    const earned = Money.of(totals.earned, currency);
    const redeemed = Money.of(totals.redeemed, currency);
    return { earned, redeemed, balance: earned.subtract(redeemed), invitees };
  }
}

export class OwnReferralCodeError extends DomainError {
  constructor() {
    super('OWN_REFERRAL_CODE', 'No puedes usar tu propio código');
  }
}

export class ReferralAlreadyClaimedError extends ConflictError {
  constructor() {
    super('REFERRAL_ALREADY_CLAIMED', 'Ya usaste un código de invitación');
  }
}

/** El beneficio es para quien todavía no se unió a un círculo (su primer Game'ya). */
export class ReferralNotEligibleError extends ConflictError {
  constructor() {
    super('REFERRAL_NOT_ELIGIBLE', 'El código es para tu primer círculo');
  }
}

/**
 * `POST /v1/me/referral/claim` (COPAYNI-51): el invitado usa el código del enlace después de
 * registrarse. Una sola vez, antes de su primer círculo y nunca el propio. El beneficio vigente
 * queda congelado para los dos.
 */
@Injectable()
export class ClaimReferralUseCase {
  private readonly logger = new Logger('Referrals');

  constructor(
    @Inject(REFERRALS) private readonly referrals: ReferralRepositoryPort,
    @Inject(REFERRAL_SETTINGS_RESOLVER) private readonly rules: ReferralSettingsResolverPort,
  ) {}

  async execute(principal: Principal, rawCode: string): Promise<Money> {
    const code = ReferralCode.parse(rawCode);
    const inviterId = await this.referrals.ownerOf(code);
    if (!inviterId) throw new NotFoundError('No existe ese código', 'REFERRAL_CODE_NOT_FOUND');
    if (inviterId === principal.userId) throw new OwnReferralCodeError();
    if (await this.referrals.inviterOf(principal.userId)) throw new ReferralAlreadyClaimedError();
    if (await this.referrals.hasJoinedACircle(principal.userId))
      throw new ReferralNotEligibleError();
    // El beneficio vigente al reclamar, que es el que queda congelado en la fila (COPAYNI-130).
    const { reward } = await this.rules.current();
    const claimed = await this.referrals.claim(principal.userId, inviterId, reward);
    if (!claimed) throw new ReferralAlreadyClaimedError();
    this.logger.log({ event: 'referrals.claimed', inviteeId: principal.userId, inviterId });
    return reward;
  }
}
