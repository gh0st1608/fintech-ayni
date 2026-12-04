import { type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * El riel de doble aprobación admite publicar una versión de un parámetro (COPAYNI-137).
 *
 * `staff_approvals.action` aceptaba una sola acción, la del fondo de garantía. La épica
 * (COPAYNI-129) dice reutilizar este riel en lugar de montar un segundo mecanismo de aprobación, y
 * tiene razón: la regla que importa —quien aprueba no puede ser quien propuso— ya la impone la
 * base aquí, y duplicarla sería duplicar la posibilidad de equivocarse.
 *
 * Lo que **no** cambia, y conviene dejar dicho: el listado filtra por `action`, así que la pantalla
 * del fondo no ve propuestas de parámetros ni al contrario. Sin ese filtro, compartir la tabla
 * habría mezclado dos cosas que no se parecen.
 */
export class ApproveBusinessParameters1765454400000 implements MigrationInterface {
  name = 'ApproveBusinessParameters1765454400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS staff_approvals_action_check',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT ck_staff_approvals_action
        CHECK (action IN ('guarantee_fund.movement', 'business_parameter.version'))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Solo revierte si no quedan propuestas de parámetros; con alguna, la restricción original
    // no se puede recrear, y es justo lo que esta migración vino a permitir.
    await queryRunner.query(
      'ALTER TABLE staff_approvals DROP CONSTRAINT IF EXISTS ck_staff_approvals_action',
    );
    await queryRunner.query(`
      ALTER TABLE staff_approvals ADD CONSTRAINT staff_approvals_action_check
        CHECK (action IN ('guarantee_fund.movement'))
    `);
  }
}
