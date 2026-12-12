import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El umbral que pide una junta **privada** para abrirse (COPAYNI-163), en el catálogo.
 *
 * Va aparte de la clave pública que sembró COPAYNI-153 y no la reemplaza: desde este ticket los
 * dos perfiles existen a la vez y cada uno tiene su propia cifra. Renombrar la otra a
 * `ORIGINATE_PUBLIC_…` habría sido más simétrico y habría dejado huérfana cualquier versión ya
 * publicada sobre ella, que es exactamente lo que la referencia `RESTRICT` existe para impedir.
 *
 * Igual que su hermana: solo el metadato, ningún valor. Sin versión publicada el puerto resuelve
 * al entorno, que es la fuente de verdad del arranque; sembrar «el valor de hoy» haría que esta
 * migración diera otro resultado sobre una base nueva con otra configuración.
 *
 * Es `entry_gate` por el mismo motivo: se comprueba al abrir una junta y nada en curso la
 * consulta, así que publicar una versión no cierra ninguna junta ya abierta ni revoca la de nadie.
 */
export class SeedOriginatePrivateGateParameter1766059200000 implements MigrationInterface {
  name = 'SeedOriginatePrivateGateParameter1766059200000';

  private static readonly KEY = 'ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Idempotente: la cadena puede correr sobre una base que ya la tenga.
    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'integer', 'juntas', true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        SeedOriginatePrivateGateParameter1766059200000.KEY,
        'Lo mismo para la junta privada (COPAYNI-163); 0 = la garantía la aporta el grupo',
      ],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    /*
     * Solo el metadato: si alguien publicó una versión, la clave se queda. Borrarla con sus
     * versiones destruiría el historial de una decisión aprobada.
     */
    await queryRunner.query(
      `DELETE FROM business_parameters p
        WHERE p.key = $1
          AND NOT EXISTS (
            SELECT 1 FROM business_parameter_versions v WHERE v.parameter_key = p.key
          )`,
      [SeedOriginatePrivateGateParameter1766059200000.KEY],
    );
  }
}
