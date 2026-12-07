import { type LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Money } from '../../../../shared/domain/value-objects/money';
import { type Cadence } from './cadence';
import { CircleTerms, InvalidCircleTermsError, MIN_CIRCLE_TURNS } from './circle-terms';

/**
 * La **cesta**: lo que tiene que coincidir para que dos personas puedan acabar en la misma junta
 * (COPAYNI-157). Son el pozo con su moneda, los turnos y la cadencia.
 *
 * Es `CircleTerms` **sin la fecha de arranque**, y esa ausencia es la razón de que exista. Una
 * junta se crea con un arranque calculado desde «hoy» (`nextStart`), así que el arranque no puede
 * ser parte de la identidad de una cola: quien se apunta hoy y quien se apunta en tres semanas
 * están pidiendo lo mismo, y si el arranque entrara en la clave serían dos colas distintas que
 * nunca se juntarían. El arranque se decide **cuando la junta nace**, y entonces es el mismo para
 * todos sus integrantes.
 *
 * Valida lo mismo que `CircleTerms` sobre lo que sí lleva, de modo que una cesta no puede existir
 * si la junta que debería producir sería inválida: nadie espera en una cola cuyo pozo no se divide
 * en cuotas exactas.
 */
export class CircleBasket {
  private constructor(
    readonly payout: Money,
    readonly turns: number,
    readonly cadence: Cadence,
  ) {}

  static of(props: { payout: Money; turns: number; cadence: Cadence }): CircleBasket {
    const { payout, turns, cadence } = props;
    if (!payout.isPositive()) throw new InvalidCircleTermsError('El payout debe ser positivo');
    if (!Number.isInteger(turns) || turns < MIN_CIRCLE_TURNS) {
      throw new InvalidCircleTermsError(
        `El círculo debe tener al menos ${MIN_CIRCLE_TURNS} turnos`,
      );
    }
    if (!CircleTerms.divides(payout, turns)) {
      throw new InvalidCircleTermsError('El payout debe dividirse en cuotas exactas');
    }
    return new CircleBasket(payout, turns, cadence);
  }

  get currency(): string {
    return this.payout.currency;
  }

  equals(other: CircleBasket): boolean {
    return (
      this.payout.equals(other.payout) &&
      this.turns === other.turns &&
      this.cadence.equals(other.cadence)
    );
  }

  /**
   * Las condiciones de la junta que esta cesta produce, arrancando en la fecha dada.
   *
   * Es el único sitio donde una cesta se convierte en términos, para que el arranque entre por un
   * solo lado: la cola guarda la cesta y la junta nace con los términos que salen de aquí.
   */
  termsStarting(startsOn: LocalDate): CircleTerms {
    return CircleTerms.create({
      payout: this.payout,
      turns: this.turns,
      cadence: this.cadence,
      startsOn,
    });
  }
}
