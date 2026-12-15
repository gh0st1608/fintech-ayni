/**
 * Fija el tope de juntas abiertas por cesta (COPAYNI-156) en su valor de producción.
 *
 * Se importa **antes que cualquier otro módulo**: ConfigModule lee el entorno al importar
 * AppModule, así que una asignación posterior no tendría efecto.
 *
 * Uno es ya el valor por defecto de la validación de entorno, así que esta línea no cambia nada
 * hoy. Está para que la prueba del contrato no dependa de que `test/setup-env.ts` siga sin
 * tocarlo: si algún día lo pusiera en cero para desatascar otra suite, aquí se vería el tope
 * apagado en lugar de un 201 inexplicable.
 */
process.env.CIRCLE_ORIGINATE_MAX_OPEN_PER_BASKET = '1';

/**
 * Y el umbral de desbordamiento en el 80 % que propuso el ticket, por la misma razón: la prueba
 * afirma que una junta desbordada deja abrir la siguiente, y eso solo es cierto con un umbral por
 * debajo del llenado completo.
 */
process.env.CIRCLE_ORIGINATE_OVERFLOW_FILL_BPS = '8000';
