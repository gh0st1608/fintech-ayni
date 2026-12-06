import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Las dos claves que gobiernan quién puede abrir una junta (COPAYNI-153), en el catálogo.
 *
 * El catálogo se siembra por migración y **no** se importa del dominio, para que la cadena siga
 * siendo replayable (COPAYNI-132). Eso significa que añadir un parámetro al código obliga a
 * añadirlo también aquí: una prueba de integración comprueba que las dos listas no se separen.
 *
 * Solo el metadato —clave, grupo, tipo, unidad—, ningún valor. Sin versión publicada, el puerto
 * resuelve al entorno, que es la fuente de verdad del arranque; sembrar «el valor de hoy» haría
 * que esta migración diera otro resultado sobre una base nueva con otra configuración.
 *
 * Las dos son `entry_gate`: se comprueban al abrir una junta y nada en curso las consulta, así que
 * publicar una versión no cierra ninguna junta ya abierta ni revoca la de nadie.
 */
export class SeedOriginateGateParameters1765627200000 implements MigrationInterface {
  name = 'SeedOriginateGateParameters1765627200000';

  private static readonly ROWS: [string, string, string, string, string][] = [
    [
      'ORIGINATE_MIN_PAID_INSTALLMENTS',
      'entry_gate',
      'integer',
      'cuotas',
      'Permiso para abrir junta (COPAYNI-153); 0 = cualquiera puede',
    ],
    [
      'ORIGINATE_MIN_COMPLETED_CIRCLES',
      'entry_gate',
      'integer',
      'juntas',
      'Requisito adicional de la junta pública; la privada no lo pide (COPAYNI-151)',
    ],
  ];

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const [key, group, type, unit, note] of SeedOriginateGateParameters1765627200000.ROWS) {
      // Idempotente: la cadena puede correr sobre una base que ya las tenga.
      await queryRunner.query(
        `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
         VALUES ($1, $2, $3, $4, true, $5)
         ON CONFLICT (key) DO NOTHING`,
        [key, group, type, unit, note],
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    /*
     * Solo el metadato: si alguien publicó una versión, la clave se queda. Borrarla con sus
     * versiones destruiría el historial de una decisión aprobada, y la referencia es `RESTRICT`
     * justamente para que no se pueda hacer por descuido.
     */
    for (const [key] of SeedOriginateGateParameters1765627200000.ROWS) {
      await queryRunner.query(
        `DELETE FROM business_parameters p
          WHERE p.key = $1
            AND NOT EXISTS (
              SELECT 1 FROM business_parameter_versions v WHERE v.parameter_key = p.key
            )`,
        [key],
      );
    }
  }
}
