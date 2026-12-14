import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El suelo de la ventana de captación de una junta nueva (COPAYNI-149), en el catálogo.
 *
 * El catálogo se siembra por migración y **no** se importa del dominio, para que la cadena siga
 * siendo replayable (COPAYNI-132). Añadir un parámetro al código obliga a añadirlo también aquí:
 * una prueba de integración comprueba que las dos listas no se separen.
 *
 * Solo el metadato, ningún valor. Sin versión publicada el puerto resuelve al entorno, donde la
 * ventana nace en 0 —apagada—, así que esta migración no mueve la fecha de arranque de ninguna
 * junta, ni de las que ya existen ni de las que se creen antes de que negocio fije el valor.
 *
 * Es `entry_gate` porque solo decide cuándo arranca una junta que todavía no existe. Subirlo no
 * mueve el arranque de ninguna junta ya creada: su `starts_on` está escrito en la fila.
 */
export class SeedMinJoinWindow1766491200000 implements MigrationInterface {
  name = 'SeedMinJoinWindow1766491200000';

  private static readonly KEY = 'CIRCLE_MIN_JOIN_WINDOW_DAYS';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Idempotente: la cadena puede correr sobre una base que ya la tenga.
    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'integer', 'días', true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        SeedMinJoinWindow1766491200000.KEY,
        'Suelo de la ventana para reunir gente (COPAYNI-149); 0 = sin suelo',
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
      [SeedMinJoinWindow1766491200000.KEY],
    );
  }
}
