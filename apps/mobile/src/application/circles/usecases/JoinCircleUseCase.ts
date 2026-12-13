import { type JoinCircleDraft, joinRequestFingerprint } from '@/domain/circles/JoinCircleDraft';
import type { JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { CircleMembershipRepositoryPort } from '@/domain/circles/ports/CircleMembershipRepositoryPort';
import type { IdGeneratorPort } from '@/domain/shared/ports/IdGeneratorPort';

import { joinRejection } from '../joinRejection';

/**
 * Confirma la unión del borrador (COPAYNI-31). La Idempotency-Key se genera una vez por pedido
 * (círculo, payout, duración y slot) y se repite en los reintentos, también si el usuario vuelve
 * atrás sin cambiar nada: si una respuesta se perdió, el backend devuelve la misma unión en vez
 * de crear otra. Cambiar el pedido genera una clave nueva.
 */
export class JoinCircleUseCase {
  private current: { fingerprint: string; key: string } | null = null;

  constructor(
    private readonly repository: CircleMembershipRepositoryPort,
    private readonly ids: IdGeneratorPort,
  ) {}

  /** `termsVersion`: la versión de los términos que el usuario aceptó (COPAYNI-86). */
  async execute(draft: JoinCircleDraft, termsVersion: string): Promise<JoinedCircle> {
    const request = draft.joinRequest();
    try {
      return await this.repository.join(
        { ...request, termsVersion },
        this.keyFor(joinRequestFingerprint(request)),
      );
    } catch (error) {
      throw joinRejection(error);
    }
  }

  private keyFor(fingerprint: string): string {
    if (this.current?.fingerprint !== fingerprint) {
      this.current = { fingerprint, key: this.ids.next() };
    }
    return this.current.key;
  }
}
