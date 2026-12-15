import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El umbral de desbordamiento de la cesta (COPAYNI-156), en el catálogo.
 *
 * El catálogo se siembra por migración y **no** se importa del dominio, para que la cadena siga
 * siendo replayable (COPAYNI-132). Añadir un parámetro al código obliga a añadirlo también aquí:
 * una prueba de integración comprueba que las dos listas no se separen.
 *
 * Solo el metadato, ningún valor. Sin versión publicada el puerto resuelve al entorno, donde el
 * umbral nace en 8000 (el 80 % que propuso el ticket).
 *
 * Es `entry_gate` como el tope al que acompaña: se consulta al **abrir** una junta y nada en curso
 * lo consulta. Subirlo o bajarlo no toca ninguna junta ya abierta; solo decide desde cuándo deja
 * de contar para quien quiere abrir la siguiente.
 */
export class SeedOriginateOverflowFill1767182400000 implements MigrationInterface {
  name = 'SeedOriginateOverflowFill1767182400000';

  private static readonly KEY = 'CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Idempotente: la cadena puede correr sobre una base que ya la tenga.
    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'integer', 'bps', true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        SeedOriginateOverflowFill1767182400000.KEY,
        'Llenado desde el que una junta abierta deja de bloquear su cesta (COPAYNI-156);' +
          ' 10000 = sin desbordamiento',
      ],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    /*
     * Solo el metadato, y solo si nadie publicó una versión: borrar una clave con historial
     * destruiría el registro de una decisión aprobada, y la referencia es `RESTRICT` para que no
     * se pueda hacer por descuido.
     */
    await queryRunner.query(
      `DELETE FROM business_parameters p
        WHERE p.key = $1
          AND NOT EXISTS (
            SELECT 1 FROM business_parameter_versions v WHERE v.parameter_key = p.key
          )`,
      [SeedOriginateOverflowFill1767182400000.KEY],
    );
  }
}
