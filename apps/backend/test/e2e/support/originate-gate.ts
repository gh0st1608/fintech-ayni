/**
 * Enciende la puerta de originación (COPAYNI-153) con los umbrales decididos por el PO.
 *
 * Se importa **antes que cualquier otro módulo**: ConfigModule lee el entorno al importar
 * AppModule, así que una asignación posterior no tendría efecto. `test/setup-env.ts` los deja en
 * cero para que las demás e2e puedan crear juntas con cuentas recién registradas.
 */
process.env.ORIGINATE_MIN_PAID_INSTALLMENTS = '6';
process.env.ORIGINATE_MIN_COMPLETED_CIRCLES = '1';
