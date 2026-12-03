import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Parámetros de negocio y sus versiones con vigencia (COPAYNI-132).
 *
 * Dos tablas. `business_parameters` es el catálogo: qué se puede cambiar y qué efecto tiene
 * cambiarlo. `business_parameter_versions` es el historial: cada valor con su vigencia, su autor,
 * su aprobador y su motivo, y **solo de inserción**, como el registro contable. Una versión
 * publicada es un hecho: si estuvo mal, se publica otra.
 *
 * **Aquí no se siembra ningún valor, a propósito.** El criterio del issue es que el valor actual
 * coincida con el del entorno, y la forma de garantizarlo sin hornear nada es no publicar ninguna
 * versión: sin versiones, el puerto de COPAYNI-133 resuelve al entorno, que es la fuente de verdad
 * del arranque. Sembrar «los valores de hoy» obligaría a la migración a leer la configuración de
 * la aplicación, y entonces la cadena sobre una base nueva dejaría de dar el mismo resultado
 * dentro de un año, con otra configuración. Lo que sí se siembra es el **catálogo**, que es
 * metadato estático: clave, grupo y tipo no dependen del ambiente.
 *
 * La clave es la misma que identifica la variable de entorno, para que la trazabilidad entre lo
 * desplegado y lo configurado sea directa.
 *
 * La vigencia es **por día** y en la zona de negocio: lo que decide es la fecha de negocio, igual
 * que el resto del ciclo. Si el PO llegara a pedir vigencia con hora, cambian el tipo y las dos
 * restricciones de abajo.
 */
export class CreateBusinessParameters1765368000000 implements MigrationInterface {
  name = 'CreateBusinessParameters1765368000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE business_parameters (
        key varchar(100) PRIMARY KEY,
        retroactivity_group varchar(20) NOT NULL
          CHECK (retroactivity_group IN ('frozen_on_accept', 'read_at_runtime', 'entry_gate')),
        value_type varchar(16) NOT NULL
          CHECK (value_type IN ('integer', 'decimal', 'boolean', 'string', 'list', 'map')),
        unit varchar(40),
        editable boolean NOT NULL DEFAULT true,
        note text,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE business_parameter_versions (
        id uuid PRIMARY KEY,
        parameter_key varchar(100) NOT NULL
          REFERENCES business_parameters (key) ON DELETE RESTRICT,
        /* Texto canónico; lo interpreta el tipo del catálogo, igual que una variable de entorno. */
        value text NOT NULL,
        /* Fecha de negocio desde la que rige (America/Lima). */
        effective_from date NOT NULL,
        proposed_by varchar(200) NOT NULL,
        approved_by varchar(200) NOT NULL,
        reason text NOT NULL,
        published_at timestamptz NOT NULL DEFAULT now(),
        /* Dos versiones del mismo parámetro no pueden empezar a regir el mismo día. */
        CONSTRAINT uq_business_parameter_versions UNIQUE (parameter_key, effective_from),
        /* Nadie se aprueba a sí mismo: la misma regla que el fondo de garantía (COPAYNI-58). */
        CONSTRAINT ck_business_parameter_versions_approver CHECK (approved_by <> proposed_by),
        CONSTRAINT ck_business_parameter_versions_reason CHECK (length(btrim(reason)) >= 10)
      )
    `);

    // «La vigente en una fecha» es el ORDER BY effective_from DESC LIMIT 1 más barato posible.
    await queryRunner.query(`
      CREATE INDEX ix_business_parameter_versions_effective
        ON business_parameter_versions (parameter_key, effective_from DESC)
    `);

    /*
     * Vigencia no anterior a la publicación. Va en un trigger y no en un `CHECK` porque comparar
     * una fecha de negocio con un `timestamptz` exige la zona, y una expresión con zona no es
     * inmutable: PostgreSQL no la admite en un `CHECK`.
     */
    await queryRunner.query(`
      CREATE FUNCTION business_parameter_reject_backdating() RETURNS trigger
        LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.effective_from < (NEW.published_at AT TIME ZONE 'America/Lima')::date THEN
          RAISE EXCEPTION 'Una versión no puede regir antes de publicarse (% < %)',
            NEW.effective_from, (NEW.published_at AT TIME ZONE 'America/Lima')::date;
        END IF;
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER tr_business_parameter_versions_no_backdating
        BEFORE INSERT ON business_parameter_versions
        FOR EACH ROW EXECUTE FUNCTION business_parameter_reject_backdating()
    `);

    // Solo de inserción, con la función que ya usa el registro contable (COPAYNI-58).
    await queryRunner.query(`
      CREATE TRIGGER tr_business_parameter_versions_immutable
        BEFORE UPDATE OR DELETE ON business_parameter_versions
        FOR EACH ROW EXECUTE FUNCTION ledger_reject_change()
    `);
    await queryRunner.query(`
      CREATE TRIGGER tr_business_parameter_versions_no_truncate
        BEFORE TRUNCATE ON business_parameter_versions
        FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_change()
    `);

    await this.seedCatalog(queryRunner);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS business_parameter_versions');
    await queryRunner.query(
      'DROP FUNCTION IF EXISTS business_parameter_reject_backdating() CASCADE',
    );
    await queryRunner.query('DROP TABLE IF EXISTS business_parameters');
  }

  /**
   * El catálogo, con la misma clasificación que `modules/parameters/domain/catalog.ts`. Se repite
   * aquí en lugar de importarse para que la migración no dependa del dominio y siga siendo
   * replayable; una prueba comprueba que las dos listas no se separen.
   */
  private async seedCatalog(queryRunner: QueryRunner): Promise<void> {
    const rows: [string, string, string, string | null, boolean][] = [
      // Grupo A: se congela al aceptar.
      ['SLOT_FASTEST_SHARE_BPS', 'frozen_on_accept', 'integer', 'bps', true],
      ['SLOT_HIGHEST_SHARE_BPS', 'frozen_on_accept', 'integer', 'bps', true],
      ['SLOT_MAX_FEE_BPS', 'frozen_on_accept', 'integer', 'bps', true],
      ['SLOT_MAX_DISCOUNT_BPS', 'frozen_on_accept', 'integer', 'bps', true],
      ['ADMIN_FEE_BPS', 'frozen_on_accept', 'integer', 'bps', true],
      ['ADMIN_FEE_MODE', 'frozen_on_accept', 'string', null, true],
      ['PAYOUT_RETENTION_COVERAGE_DAYS', 'frozen_on_accept', 'integer', 'días', true],
      ['PAYOUT_RETENTION_MAX_POT_BPS', 'frozen_on_accept', 'integer', 'bps', true],
      ['SAVING_CASHBACK_BPS', 'frozen_on_accept', 'map', 'meses:bps', true],
      ['REFERRAL_REWARD_AMOUNT', 'frozen_on_accept', 'integer', 'unidades menores', true],
      // Grupo B: lo relee el motor.
      ['DELINQUENCY_GRACE_DAYS', 'read_at_runtime', 'integer', 'días', true],
      ['DELINQUENCY_GRACE_DAYS_BY_CADENCE', 'read_at_runtime', 'map', 'cadencia:días', true],
      ['LATE_FEE_BPS', 'read_at_runtime', 'integer', 'bps', true],
      ['LATE_FEE_BPS_BY_CADENCE', 'read_at_runtime', 'map', 'cadencia:bps', true],
      ['EXPULSION_REFUND_PENALTY_BPS', 'read_at_runtime', 'integer', 'bps', true],
      ['GUARANTEE_FUND_FEE_SHARE_BPS', 'read_at_runtime', 'integer', 'bps', false],
      ['CIRCLE_INSTALLMENT_DUE_DAY', 'read_at_runtime', 'integer', 'día del mes', false],
      ['CIRCLE_START_APPROVAL_DAYS', 'read_at_runtime', 'integer', 'días', false],
      ['AGREEMENT_SIGNATURE_TTL_HOURS', 'read_at_runtime', 'integer', 'horas', false],
      ['CIRCLE_TERMS_VERSION', 'read_at_runtime', 'string', null, false],
      // Grupo C: puerta de entrada.
      ['JOIN_PAYOUT_MIN', 'entry_gate', 'integer', 'unidades menores', true],
      ['JOIN_PAYOUT_MAX', 'entry_gate', 'integer', 'unidades menores', true],
      ['JOIN_PAYOUT_STEP', 'entry_gate', 'integer', 'unidades menores', true],
      ['CIRCLE_DURATION_OPTIONS', 'entry_gate', 'list', 'turnos', true],
      ['CIRCLE_TURNS_MIN', 'entry_gate', 'integer', 'turnos', true],
      ['CIRCLE_TURNS_MAX', 'entry_gate', 'integer', 'turnos', true],
      ['CIRCLE_CADENCES_ENABLED', 'entry_gate', 'list', null, true],
      ['CIRCLE_ASSIGNMENT_STRATEGY', 'entry_gate', 'string', null, true],
      ['CIRCLE_START_OFFSET_MONTHS', 'entry_gate', 'integer', 'meses', true],
      ['RECOMMENDED_CIRCLES_LIMIT', 'entry_gate', 'integer', 'juntas', true],
      ['TRUST_FASTEST_MIN_COMPLETED_CIRCLES', 'entry_gate', 'integer', 'juntas', true],
      ['GUARANTEE_FUND_MIN_INSTALLMENTS_PER_CIRCLE', 'entry_gate', 'integer', 'cuotas', true],
      ['JOIN_IDENTITY_CHECK', 'entry_gate', 'string', null, true],
      ['JOIN_MONTHLY_PAYIN_LIMIT', 'entry_gate', 'integer', 'unidades menores', true],
      ['PAYIN_LIMIT_INCOME_SHARE_BPS', 'entry_gate', 'integer', 'bps', true],
      ['PAYOUT_METHODS', 'entry_gate', 'list', null, true],
      ['PAYOUT_METHODS_UNAVAILABLE', 'entry_gate', 'list', null, true],
      ['PAYOUT_METHODS_NO_CHARGE', 'entry_gate', 'list', null, true],
      ['SAVING_PLANS', 'entry_gate', 'map', 'plan:monto', true],
      ['SAVING_PROGRAM_MAX', 'entry_gate', 'integer', 'unidades menores', true],
      ['REFERRAL_MAX_REWARDED_INVITES', 'entry_gate', 'integer', 'invitaciones', true],
      ['REFERRAL_LINK_BASE_URL', 'entry_gate', 'string', null, true],
      ['NOTIFICATION_DUE_SOON_DAYS', 'entry_gate', 'integer', 'días', true],
      ['NOTIFICATION_DUE_SOON_DAYS_BY_CADENCE', 'entry_gate', 'map', 'cadencia:días', true],
      ['IDENTITY_CONSENT_VERSION', 'entry_gate', 'string', null, true],
      ['IDENTITY_MAX_REJECTED_ATTEMPTS', 'entry_gate', 'integer', 'intentos', true],
      ['IDENTITY_SESSION_TTL_HOURS', 'entry_gate', 'integer', 'horas', true],
      ['STAFF_APPROVAL_TTL_HOURS', 'entry_gate', 'integer', 'horas', true],
      ['SUPPORTED_CURRENCIES', 'entry_gate', 'list', null, true],
      ['EXCHANGE_RATES', 'entry_gate', 'map', 'moneda:tasa', true],
      ['DEFAULT_CURRENCY', 'entry_gate', 'string', null, false],
      ['BUSINESS_TIME_ZONE', 'entry_gate', 'string', null, false],
    ];
    for (const [key, group, type, unit, editable] of rows) {
      await queryRunner.query(
        `INSERT INTO business_parameters (key, retroactivity_group, value_type, unit, editable)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (key) DO NOTHING`,
        [key, group, type, unit, editable],
      );
    }
  }
}
