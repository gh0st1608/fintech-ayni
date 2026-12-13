import type { CircleQuoteRepositoryPort } from '@/domain/circles/ports/CircleQuoteRepositoryPort';
import type { InstallmentQuote } from '@/domain/circles/value-objects/InstallmentOption';
import type { Cadence } from '@/domain/circles/MyCircleDetail';
import type { Money } from '@/domain/shared/value-objects/Money';

/**
 * Cuotas posibles para el payout elegido, de menor a mayor duración. La app no las calcula: el
 * servidor devuelve solo las combinaciones que existen para ese monto (COPAYNI-125).
 *
 * Cuando no existe ninguna, pasa adelante los montos cercanos que sí, también ordenados: son lo
 * que la pantalla enseña en lugar de un callejón sin salida (COPAYNI-161).
 */
export class ListInstallmentOptionsUseCase {
  constructor(private readonly repository: CircleQuoteRepositoryPort) {}

  async execute(payout: Money, cadence?: Cadence, signal?: AbortSignal): Promise<InstallmentQuote> {
    const { options, alternatives } = await this.repository.listInstallmentOptions(
      payout,
      cadence,
      signal,
    );
    return {
      options: [...options].sort((a, b) => a.turns - b.turns),
      alternatives: [...alternatives]
        // De menor a mayor monto: el cercano por debajo primero, como lo manda el backend.
        .sort((a, b) => a.payout.amount - b.payout.amount)
        .map((alternative) => ({
          payout: alternative.payout,
          options: [...alternative.options].sort((a, b) => a.turns - b.turns),
        })),
    };
  }
}
