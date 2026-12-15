/**
 * Pasarela del ciclo simulada, para las e2e que llegan a mover dinero del ciclo: pagar una
 * devolución liberada (COPAYNI-145) o la de un cobro de deuda (COPAYNI-170). Sin esto el
 * contenedor resuelve `UnconfiguredCyclePayments`, que rechaza todo pago (pending-scope D1), y la
 * prueba mediría la falta de proveedor en vez del flujo.
 *
 * Se importa antes que cualquier otro módulo: ConfigModule lee el entorno al importar AppModule.
 */
process.env.CIRCLE_PAYMENTS_ADAPTER = 'fake';
