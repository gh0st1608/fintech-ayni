/**
 * Enciende el margen de emparejamiento por pozo (COPAYNI-155).
 *
 * Se importa **antes que cualquier otro módulo**: ConfigModule lee el entorno al importar
 * AppModule, así que una asignación posterior no tendría efecto.
 *
 * El resto de la suite lo deja en cero, que es el valor de producción, para que ninguna otra e2e
 * acabe emparejada con una junta que no pidió y termine hablando del margen en lugar de lo que
 * prueba. 1000 bps sobre 3.000.000 son 300.000.
 */
process.env.CIRCLE_MATCH_PAYOUT_TOLERANCE_BPS = '1000';
