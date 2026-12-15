/**
 * Las dos excepciones que se le restan a una deuda por impago: lo condonado del cargo por mora
 * (COPAYNI-143) y lo quitado del saldo (COPAYNI-144).
 *
 * Viven aquí porque ya hay dos lecturas que las necesitan sobre la misma fila —el cobro de la
 * deuda y la restauración del ciclo, que decide si la devolución se congela— y las dos tienen que
 * contar lo mismo. Las vistas del back-office no usan estas expresiones: agregan antes de unir
 * (`sql-delinquency.query.ts`), porque sumar por fila multiplicaría las filas por excepción.
 */

/** Lo condonado de la expulsión de esa tabla o alias. */
export const waivedOf = (expulsions: string): string =>
  `coalesce((SELECT sum(w.amount) FROM delinquency_waivers w
               WHERE w.expulsion_id = ${expulsions}.id), 0)`;

/** Lo quitado de la deuda de esa expulsión. */
export const writtenOffOf = (expulsions: string): string =>
  `coalesce((SELECT sum(o.amount) FROM debt_writeoffs o
               WHERE o.expulsion_id = ${expulsions}.id), 0)`;

/**
 * Lo que de verdad queda por cobrar: lo vencido más el cargo, menos las dos excepciones. Cero si
 * la deuda ya se saldó, se cerró por quita o la expulsión se revirtió (COPAYNI-146), que es la
 * única de las tres que dice que la deuda **no debió existir**. Es el mismo cálculo que
 * `outstandingOf` hace en la aplicación, escrito en SQL para poder decidir sin traerse la deuda
 * entera.
 */
export const outstandingDebtOf = (expulsions: string): string =>
  `(CASE WHEN ${expulsions}.settled_at IS NOT NULL OR ${expulsions}.written_off_at IS NOT NULL
              OR ${expulsions}.reverted_at IS NOT NULL
         THEN 0
         ELSE greatest(${expulsions}.overdue_amount + ${expulsions}.late_fee_amount
                       - ${waivedOf(expulsions)} - ${writtenOffOf(expulsions)}, 0)
    END)`;
