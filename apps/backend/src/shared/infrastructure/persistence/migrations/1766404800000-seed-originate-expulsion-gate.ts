import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Las expulsiones toleradas al abrir una junta (COPAYNI-163), en el catálogo.
 *
 * Una sola clave para las dos visibilidades: la privada perdona el historial —el grupo conoce a
 * quien invita y responde por él— pero no la conducta. Si quien abre deja de pagar después de
 * cobrar, quien responde es el fondo de garantía, y eso no lo cambia que los miembros sean
 * familia. Separarla por visibilidad sería afirmar lo contrario sin que nadie lo haya decidido.
 *
 * Igual que las otras tres puertas de originar: solo el metadato, ningún valor. Sin versión
 * publicada el puerto resuelve al entorno, que es la fuente de verdad del arranque; sembrar «el
 * valor de hoy» haría que esta migración diera otro resultado sobre una base nueva con otra
 * configuración.
 *
 * Es `entry_gate` por el mismo motivo: se comprueba al abrir una junta y nada en curso la
 * consulta, así que publicar una versión no cierra ninguna junta ya abierta ni revoca la de nadie.
 */
export class SeedOriginateExpulsionGate1766404800000 implements MigrationInterface {
  name = 'SeedOriginateExpulsionGate1766404800000';

  private static readonly KEY = 'ORIGINATE_MAX_EXPULSIONS';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Idempotente: la cadena puede correr sobre una base que ya la tenga.
    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'integer', 'expulsiones', true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        SeedOriginateExpulsionGate1766404800000.KEY,
        'Expulsiones toleradas al abrir junta, de cualquier visibilidad (COPAYNI-163)',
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
      [SeedOriginateExpulsionGate1766404800000.KEY],
    );
  }
}
