export const PARAMETER_IMPACT = Symbol('PARAMETER_IMPACT');

/**
 * Lo que hay que contar en la base para decir a quién alcanzaría un cambio (COPAYNI-136).
 *
 * Son dos preguntas, una por grupo con riesgo de retroactividad, y las dos se responden contando
 * **lo que falta congelar**, no lo que existe: con el congelado hecho el número es cero, y la
 * vista previa puede decirlo con una cifra en lugar de con una promesa.
 */
export interface ParameterImpactPort {
  /**
   * Juntas que aportan y **todavía no** tienen su política de mora congelada: son exactamente las
   * que un cambio del grupo que se relee en ejecución alcanzaría. Con COPAYNI-130 aplicado y al
   * menos una corrida del motor, es cero.
   */
  runningCirclesWithoutFrozenPolicy(): Promise<number>;
  /** Juntas que aportan, para poner el número anterior en contexto. */
  runningCircles(): Promise<number>;
  /**
   * Membresías sin precio congelado: las que un cambio del grupo congelado alcanzaría. Desde
   * COPAYNI-131 la columna es `NOT NULL`, así que es cero y la base lo garantiza.
   */
  membershipsWithoutFrozenPrice(): Promise<number>;
}
