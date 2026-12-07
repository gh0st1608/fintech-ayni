/**
 * Enciende la cola de originación (COPAYNI-157): la junta nace con todos sus integrantes.
 *
 * Se importa **antes que cualquier otro módulo**: ConfigModule lee el entorno al importar
 * AppModule, así que una asignación posterior no tendría efecto.
 *
 * Es el único archivo que la enciende, igual que `originate-gate`. El resto de la suite se queda
 * en `immediate`, que es el valor de producción: con la cola puesta, ninguna otra e2e podría abrir
 * la junta que necesita para probar lo suyo, porque abrirla pasaría a ser esperar.
 */
process.env.CIRCLE_ORIGINATION_MODE = 'queue';

/**
 * Y baja el umbral de confianza al valor de dev y de prd (0).
 *
 * `test/setup-env.ts` lo sube a 1 para poder ejercitar la regla del turno más rápido, y con eso
 * puesto **una cola no puede nacer**: el turno 1 es `fastest_payout`, así que solo podría tomarlo
 * quien ya terminó una junta, y ninguna cuenta nueva lo es. Es una consecuencia real del producto,
 * no un apaño de la prueba: mientras el umbral sea mayor que cero, una cesta solo se completa si
 * alguien con historial toma el primer turno. Está anotado en `docs/api/circles.md`.
 */
process.env.TRUST_FASTEST_MIN_COMPLETED_CIRCLES = '0';
