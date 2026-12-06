import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Quién originó cada junta (COPAYNI-152).
 *
 * Hoy abrir una junta es un efecto secundario de unirse: `circleId: null` significa «abre una
 * nueva», pero nada lo declara y, sobre todo, **nada lo registra**. Sin este dato no hay a qué
 * aplicar un permiso ni qué contar, que es lo que necesitan el perfil habilitado (COPAYNI-153) y
 * el tope por cesta (COPAYNI-156).
 *
 * Aditiva y anulable a propósito: las juntas que ya existen no tienen originador conocido y
 * **inventarlo sería peor que no tenerlo**. Poner al miembro del turno 1 parece razonable y no lo
 * es: con `fill_oldest` el turno 1 lo toma quien eligió ese turno, no quien abrió la junta. Un
 * `NULL` dice «no se sabe», que es la verdad.
 *
 * Sin clave ajena a `users`: la tabla de juntas no la tiene para ninguna otra columna de usuario
 * —las membresías sí—, y añadirla solo aquí daría una garantía desigual y un bloqueo al borrar
 * una persona que el resto del esquema no impone.
 */
export class RecordCircleOriginator1765540800000 implements MigrationInterface {
  name = 'RecordCircleOriginator1765540800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE circles ADD COLUMN IF NOT EXISTS originated_by uuid NULL');
    // Para contar cuántas juntas tiene abiertas una persona (COPAYNI-156) sin recorrer la tabla.
    // Parcial: las filas sin originador son las antiguas y no se consultan por este camino.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS ix_circles_originated_by
        ON circles (originated_by) WHERE originated_by IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS ix_circles_originated_by');
    await queryRunner.query('ALTER TABLE circles DROP COLUMN IF EXISTS originated_by');
  }
}
