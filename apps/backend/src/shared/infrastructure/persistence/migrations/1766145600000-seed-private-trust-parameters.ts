import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * La regla de confianza por tipo de turno, desdoblada por visibilidad en el catálogo
 * (COPAYNI-168, decisión del 2026-12-12: se relaja dentro de una junta privada).
 *
 * Tres claves nuevas y ninguna renombrada. `TRUST_FASTEST_MIN_COMPLETED_CIRCLES` ya existía desde
 * la creación del catálogo y sigue significando lo mismo —el historial que pide cobrar primero en
 * una junta pública—, así que llamarla `TRUST_PUBLIC_…` habría sido más simétrico a cambio de
 * dejar huérfana cualquier versión ya publicada sobre ella, que es lo que la referencia `RESTRICT`
 * existe para impedir. La asimetría del nombre es el precio de no romper historial aprobado.
 *
 * Solo el metadato, ningún valor, como las demás siembras del catálogo: sin versión publicada el
 * puerto resuelve al entorno, que es la fuente de verdad del arranque. Sembrar «el valor de hoy»
 * haría que esta migración diera otro resultado sobre una base nueva con otra configuración.
 *
 * Las tres son `entry_gate`: se comprueban al tomar un turno y nada en curso las consulta. El
 * turno que alguien ya tomó vive en su membresía con su precio congelado, así que publicar una
 * versión más estricta no revoca ningún turno concedido, y una más laxa no se lo devuelve a quien
 * ya fue rechazado —tendrá que volver a pedirlo, que es lo correcto: la decisión se toma al unirse.
 */
export class SeedPrivateTrustParameters1766145600000 implements MigrationInterface {
  name = 'SeedPrivateTrustParameters1766145600000';

  private static readonly PARAMETERS: readonly [string, string, string | null, string][] = [
    [
      'TRUST_PRIVATE_FASTEST_MIN_COMPLETED_CIRCLES',
      'integer',
      'juntas',
      'Lo mismo en una junta privada (COPAYNI-168); separado para que subir el público no la cierre',
    ],
    [
      'TRUST_INCOME_CHECK',
      'string',
      null,
      'required | not_required: si el turno intermedio de una pública pide comprobante (COPAYNI-48)',
    ],
    [
      'TRUST_PRIVATE_INCOME_CHECK',
      'string',
      null,
      'Lo mismo en una privada (COPAYNI-168); not_required = la garantía la aporta el grupo',
    ],
  ];

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const [key, valueType, unit, note] of SeedPrivateTrustParameters1766145600000.PARAMETERS) {
      // Idempotente: la cadena puede correr sobre una base que ya las tenga.
      await queryRunner.query(
        `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
         VALUES ($1, 'entry_gate', $2, $3, true, $4)
         ON CONFLICT (key) DO NOTHING`,
        [key, valueType, unit, note],
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    /*
     * Solo el metadato: la clave sobre la que alguien publicó una versión se queda. Borrarla con
     * sus versiones destruiría el historial de una decisión aprobada.
     */
    for (const [key] of SeedPrivateTrustParameters1766145600000.PARAMETERS) {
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
