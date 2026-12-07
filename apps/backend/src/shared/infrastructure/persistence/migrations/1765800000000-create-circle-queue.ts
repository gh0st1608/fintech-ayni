import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * La **cola de una cesta** (COPAYNI-157): quienes esperan a que su junta nazca con todos sus
 * integrantes, en lugar de que nazca vacía y espere a llenarse.
 *
 * Una fila por espera, con la cesta repetida en la fila (pozo, moneda, turnos y cadencia) y no en
 * una tabla de cestas aparte. La cesta no es una entidad: es la clave por la que se agrupa a quien
 * pide lo mismo, no tiene estado propio ni ciclo de vida, y una tabla padre solo añadiría una fila
 * que hay que crear, bloquear y limpiar. **La fecha de arranque no está**, a propósito: la decide
 * el nacimiento, y si formara parte de la clave quien se apunta hoy y quien se apunta en tres
 * semanas estarían en dos colas distintas que nunca se juntarían.
 *
 * Los tres índices únicos son la barrera ante solicitudes simultáneas, igual que en
 * `circle_memberships`:
 *
 * 1. Un turno de una cesta lo espera **una** persona. Parcial —solo sobre lo que espera— porque
 *    una espera convertida o liberada ya no reserva nada, y si el índice las contara, la misma
 *    cesta no podría volver a formarse nunca.
 * 2. Una persona espera en **una** cola a la vez. El límite de pay-in es mensual y de la persona,
 *    así que dos colas que se completaran el mismo día podrían comprometerla por encima de su
 *    límite sin que ninguna de las dos lo hubiera podido ver al validarla.
 * 3. La clave de idempotencia es única por persona en toda su historia, y por eso ese índice
 *    **no** es parcial: un reintento tiene que encontrar su espera original aunque la junta ya
 *    haya nacido, y responder lo mismo que la primera vez.
 *
 * El desenlace vive en la misma fila (`circle_id` con `converted_at`, o `released_at` con su
 * motivo) y es excluyente: una espera o se convirtió en membresía, o se liberó, o sigue esperando.
 * Se conserva en lugar de borrarse porque es la traza de por qué alguien dejó de esperar, que es
 * lo que hay que medir para saber si la cola funciona.
 *
 * Siembra también el modo de originación en el catálogo de parámetros. El catálogo se siembra por
 * migración y no se importa del dominio, para que la cadena siga siendo replayable (COPAYNI-132);
 * va en esta misma migración porque es el interruptor de esta tabla, y separarlos dejaría la cola
 * sin forma de encenderse. Solo el metadato, ningún valor: sin versión publicada el puerto
 * resuelve al entorno, donde el modo nace en `immediate`, así que aplicarla no cambia ningún
 * flujo.
 */
export class CreateCircleQueue1765800000000 implements MigrationInterface {
  name = 'CreateCircleQueue1765800000000';

  private static readonly PARAMETER_KEY = 'CIRCLE_ORIGINATION_MODE';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE circle_queue_entries (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
        /* La cesta: lo que tiene que coincidir para acabar en la misma junta. */
        payout_amount bigint NOT NULL CHECK (payout_amount > 0),
        currency char(3) NOT NULL,
        turns smallint NOT NULL CHECK (turns >= 2),
        cadence varchar(16) NOT NULL,
        /* Turno reservado; se elige al apuntarse porque decide el precio y el tipo de puesto. */
        position smallint NOT NULL CHECK (position >= 1),
        idempotency_key varchar(255) NOT NULL,
        /* Versión de los términos aceptada al apuntarse (COPAYNI-86). */
        terms_version varchar(32) NOT NULL,
        enqueued_at timestamptz NOT NULL DEFAULT now(),
        /* Desenlace: la junta que nació con esta espera… */
        circle_id uuid REFERENCES circles (id) ON DELETE RESTRICT,
        converted_at timestamptz,
        /* …o por qué dejó de esperar. */
        released_at timestamptz,
        release_reason varchar(20)
          CHECK (release_reason IN ('left', 'not_eligible')),
        /* El pozo se reparte en cuotas exactas: la misma invariante que CircleTerms. */
        CONSTRAINT ck_circle_queue_entries_installment CHECK (payout_amount % turns = 0),
        CONSTRAINT ck_circle_queue_entries_position CHECK (position <= turns),
        CONSTRAINT ck_circle_queue_entries_converted
          CHECK ((circle_id IS NULL) = (converted_at IS NULL)),
        CONSTRAINT ck_circle_queue_entries_released
          CHECK ((released_at IS NULL) = (release_reason IS NULL)),
        /* Una espera no se convierte y se libera a la vez. */
        CONSTRAINT ck_circle_queue_entries_outcome
          CHECK (converted_at IS NULL OR released_at IS NULL)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_circle_queue_entries_position
        ON circle_queue_entries (payout_amount, currency, turns, cadence, position)
        WHERE circle_id IS NULL AND released_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_circle_queue_entries_waiting_user
        ON circle_queue_entries (user_id)
        WHERE circle_id IS NULL AND released_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_circle_queue_entries_user_idempotency_key
        ON circle_queue_entries (user_id, idempotency_key)
    `);
    // «La cola de esta cesta, por orden de llegada» es la consulta de cada petición.
    await queryRunner.query(`
      CREATE INDEX ix_circle_queue_entries_basket
        ON circle_queue_entries (payout_amount, currency, turns, cadence, enqueued_at)
        WHERE circle_id IS NULL AND released_at IS NULL
    `);

    await queryRunner.query(
      `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable, note)
       VALUES ($1, 'entry_gate', 'string', NULL, true, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        CreateCircleQueue1765800000000.PARAMETER_KEY,
        'immediate | queue (COPAYNI-157); queue hace nacer la junta con todos sus integrantes',
      ],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS circle_queue_entries');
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
      [CreateCircleQueue1765800000000.PARAMETER_KEY],
    );
  }
}
