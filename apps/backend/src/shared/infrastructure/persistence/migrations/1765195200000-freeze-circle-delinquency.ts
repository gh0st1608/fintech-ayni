import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * La política de mora se congela en la junta (COPAYNI-130).
 *
 * Hoy `delinquencyFor` resuelve gracia, cargo por mora y penalidad de devolución contra la
 * configuración vigente en cada corrida del motor, no contra la que regía cuando la junta arrancó.
 * Mientras siga así, abrir estos parámetros en el back-office (COPAYNI-129, grupo B) significa que
 * el primer cambio de finanzas recalcula el cargo por mora de cuotas ya vencidas y contradice el
 * pagaré que el miembro firmó. Es el mismo patrón que el precio del slot (COPAYNI-55), que se
 * copia a la membresía al unirse y se lee desde ahí.
 *
 * **Expansión sola: las columnas admiten nulo y aquí no se rellena nada.** El relleno lo hace el
 * propio motor: el `UPDATE` de `save` escribe la política con `COALESCE`, de modo que la primera
 * corrida posterior al despliegue la fija con los valores vigentes —que son los que esa junta ya
 * estaba usando, así que no cambia de comportamiento— y ninguna corrida posterior la sobreescribe.
 * Una junta que todavía reúne miembros no se fija: tiene que poder arrancar con la política nueva.
 *
 * Hacerlo así y no en SQL es a propósito: la política vive en variables de entorno y por cadencia
 * (COPAYNI-111), y una migración que lea la configuración de la aplicación deja de ser replayable
 * —la cadena sobre una base nueva tiene que dar el mismo esquema dentro de un año, con otra
 * configuración—. El motor, en cambio, ya tiene resuelta la política de cada cadencia.
 *
 * Tres columnas y no un `jsonb` como `circle_memberships.price`: son tres escalares que no van a
 * crecer, el `CHECK` las valida en la base, y finanzas va a querer preguntar desde el back-office
 * qué juntas siguen con la mora anterior, que con `jsonb` sería incómodo.
 *
 * La contracción —imponer `NOT NULL` y retirar el respaldo— va en un issue posterior, cuando no
 * queden nulos en ninguna junta que aporte.
 */
export class FreezeCircleDelinquency1765195200000 implements MigrationInterface {
  name = 'FreezeCircleDelinquency1765195200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE circles
        ADD COLUMN delinquency_grace_days smallint,
        ADD COLUMN delinquency_late_fee_bps integer,
        ADD COLUMN delinquency_refund_penalty_bps integer
    `);
    // Los tres van juntos: media política congelada sería peor que ninguna, porque el respaldo
    // solo entra cuando falta todo y leería un valor de hoy junto a dos de entonces.
    await queryRunner.query(`
      ALTER TABLE circles ADD CONSTRAINT ck_circles_delinquency_complete
        CHECK (num_nulls(delinquency_grace_days, delinquency_late_fee_bps,
                         delinquency_refund_penalty_bps) IN (0, 3))
    `);
    await queryRunner.query(`
      ALTER TABLE circles ADD CONSTRAINT ck_circles_delinquency_range
        CHECK (delinquency_grace_days IS NULL
               OR (delinquency_grace_days >= 0
                   AND delinquency_late_fee_bps BETWEEN 0 AND 10000
                   AND delinquency_refund_penalty_bps BETWEEN 0 AND 10000))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE circles DROP CONSTRAINT IF EXISTS ck_circles_delinquency_range',
    );
    await queryRunner.query(
      'ALTER TABLE circles DROP CONSTRAINT IF EXISTS ck_circles_delinquency_complete',
    );
    await queryRunner.query(`
      ALTER TABLE circles
        DROP COLUMN IF EXISTS delinquency_grace_days,
        DROP COLUMN IF EXISTS delinquency_late_fee_bps,
        DROP COLUMN IF EXISTS delinquency_refund_penalty_bps
    `);
  }
}
