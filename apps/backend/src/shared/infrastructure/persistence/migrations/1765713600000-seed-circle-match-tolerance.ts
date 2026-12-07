import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El margen del pozo al emparejar (COPAYNI-155), en el catálogo.
 *
 * El catálogo se siembra por migración y **no** se importa del dominio, para que la cadena siga
 * siendo replayable (COPAYNI-132). Añadir un parámetro al código obliga a añadirlo también aquí:
 * una prueba de integración comprueba que las dos listas no se separen.
 *
 * Solo el metadato, ningún valor. Sin versión publicada el puerto resuelve al entorno, donde la
 * clave nace en cero, así que esta migración no cambia a nadie de cesta: deja el parámetro
 * disponible para que el PO decida el margen cuando quiera, y nada más.
 *
 * Es `entry_gate` porque se consulta al **elegir** la junta, antes de que exista una membresía.
 * Publicar un margen nuevo no mueve a nadie que ya se unió: su junta y su pozo están en su
 * membresía, y el margen no vuelve a consultarse para ella.
 */
export class SeedCircleMatchTolerance1765713600000 implements MigrationInterface {
  name = 'SeedCircleMatchTolerance1765713600000';

  private static readonly KEY = 'CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Idempotente: la cadena puede correr sobre una base que ya la tenga.
    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'integer', 'bps', true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        SeedCircleMatchTolerance1765713600000.KEY,
        'Margen del pozo al emparejar (COPAYNI-155); 0 = solo coincidencia exacta',
      ],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    /*
     * Solo el metadato: si alguien publicó una versión, la clave se queda. Borrarla con sus
     * versiones destruiría el historial de una decisión aprobada, y la referencia es `RESTRICT`
     * justamente para que no se pueda hacer por descuido.
     */
    await queryRunner.query(
      `DELETE FROM business_parameters p
        WHERE p.key = $1
          AND NOT EXISTS (
            SELECT 1 FROM business_parameter_versions v WHERE v.parameter_key = p.key
          )`,
      [SeedCircleMatchTolerance1765713600000.KEY],
    );
  }
}
