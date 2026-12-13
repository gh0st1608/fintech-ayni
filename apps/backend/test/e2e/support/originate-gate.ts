/**
 * Enciende la puerta de originación (COPAYNI-153) con los umbrales decididos por el PO.
 *
 * Se importa **antes que cualquier otro módulo**: ConfigModule lee el entorno al importar
 * AppModule, así que una asignación posterior no tendría efecto. `test/setup-env.ts` los deja en
 * cero para que las demás e2e puedan crear juntas con cuentas recién registradas.
 */
process.env.ORIGINATE_MIN_PAID_INSTALLMENTS = '6';
process.env.ORIGINATE_MIN_COMPLETED_CIRCLES = '1';
/*
 * El umbral de la privada queda en cero, que es lo decidido (COPAYNI-163): allí la garantía la
 * aporta el grupo que invita. Se escribe aunque sea el valor por omisión para que este archivo
 * diga los **dos** perfiles; leer solo dos líneas haría pensar que hay un único umbral.
 */
process.env.ORIGINATE_PRIVATE_MIN_COMPLETED_CIRCLES = '0';
/*
 * Y ninguna de las dos tolera una expulsión (COPAYNI-163): la privada perdona el historial, no la
 * conducta. También es el valor por omisión, y se escribe por lo mismo: el perfil son cuatro
 * cifras y este archivo tiene que decir las cuatro.
 */
process.env.ORIGINATE_MAX_EXPULSIONS = '0';
