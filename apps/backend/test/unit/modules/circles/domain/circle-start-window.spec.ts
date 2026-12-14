import { nextStart } from '@src/modules/circles/domain/services/circle-start';
import { Cadence } from '@src/modules/circles/domain/value-objects/cadence';
import { LocalDate } from '@src/shared/domain/value-objects/local-date';

/**
 * La ventana que una junta nueva tiene para reunir gente (COPAYNI-149).
 *
 * El defecto medido: una junta mensual creada el 30 de noviembre arrancaba el 1 de diciembre
 * —igual que una creada el 2— y dejaba de admitir miembros a medianoche. La junta `760d3ebb` del
 * entorno local estuvo unible 19 minutos y quedó con 1 de 4 miembros.
 *
 * Lo que estas pruebas fijan es el suelo y, sobre todo, que las dos invariantes que ya existían
 * sigan en pie: el día 1 en mensual (COPAYNI-108) y el desplazamiento en la unidad de la cadencia
 * (COPAYNI-114). Un arreglo que garantizara la ventana rompiendo cualquiera de las dos sería peor
 * que el defecto.
 */
describe('La ventana de captación de una junta nueva (COPAYNI-149)', () => {
  const FIN_DE_MES = LocalDate.parse('2026-11-30');
  const MITAD_DE_MES = LocalDate.parse('2026-11-15');

  describe('el defecto que arregla', () => {
    it('una mensual creada el último día del mes se va al mes siguiente', () => {
      // Sin suelo arrancaba el 1 de diciembre: un día de ventana, y en la práctica unas horas.
      expect(nextStart(FIN_DE_MES, Cadence.monthly, 1).toString()).toBe('2026-12-01');

      // Con una semana de suelo se va a enero, donde la ventana es de 32 días.
      expect(nextStart(FIN_DE_MES, Cadence.monthly, 1, 7).toString()).toBe('2027-01-01');
    });

    it('la ventana garantizada es la que la consulta aplica, y cuenta hoy', () => {
      // `joinable()` admite mientras `starts_on > hoy`, así que la junta que arranca mañana es
      // unible hoy y solo hoy: un día. Con suelo 1 vale; con 2 ya no.
      const unDia = LocalDate.parse('2026-12-01');
      expect(FIN_DE_MES.daysUntil(unDia)).toBe(1);

      expect(nextStart(FIN_DE_MES, Cadence.monthly, 1, 1).toString()).toBe('2026-12-01');
      expect(nextStart(FIN_DE_MES, Cadence.monthly, 1, 2).toString()).toBe('2027-01-01');
    });

    it('con el suelo alto no se queda a medias: busca hasta encontrarlo', () => {
      // 28 días es el tope que impone la validación de entorno. Desde el 30 de noviembre, el 1 de
      // diciembre da 1 día y el 1 de enero da 32: basta un paso. Lo que se fija es que el
      // resultado cumpla el suelo, no cuántos pasos hicieron falta.
      const start = nextStart(FIN_DE_MES, Cadence.monthly, 1, 28);

      expect(FIN_DE_MES.daysUntil(start)).toBeGreaterThanOrEqual(28);
    });
  });

  describe('las invariantes que no se pueden romper', () => {
    it('una mensual sigue arrancando el día 1, se desplace o no', () => {
      for (const suelo of [0, 1, 7, 14, 28]) {
        for (const hoy of [FIN_DE_MES, MITAD_DE_MES, LocalDate.parse('2026-11-01')]) {
          expect(nextStart(hoy, Cadence.monthly, 1, suelo).toString()).toMatch(/-01$/);
        }
      }
    });

    it('el desplazamiento es de la cadencia y no de un mes', () => {
      // Una semanal creada hoy arranca en 7 días. Con 10 de suelo no salta al mes siguiente: da
      // un paso más de los suyos y arranca en 14. Desplazarla un mes sería esperar más que lo
      // que la junta entera dura.
      expect(nextStart(MITAD_DE_MES, Cadence.weekly, 1).toString()).toBe('2026-11-22');
      expect(nextStart(MITAD_DE_MES, Cadence.weekly, 1, 10).toString()).toBe('2026-11-29');

      // Y la quincenal, en quincenas.
      expect(nextStart(MITAD_DE_MES, Cadence.biweekly, 1).toString()).toBe('2026-11-29');
      expect(nextStart(MITAD_DE_MES, Cadence.biweekly, 1, 20).toString()).toBe('2026-12-13');
    });
  });

  describe('equivalencia: sin suelo nada cambia', () => {
    /** Los mismos casos que la prueba de cadencias ya afirmaba, uno a uno. */
    const DE_SIEMPRE = LocalDate.parse('2026-10-15');

    it('con la ventana apagada devuelve exactamente la fecha de antes', () => {
      expect(nextStart(DE_SIEMPRE, Cadence.monthly, 1).toString()).toBe('2026-11-01');
      expect(nextStart(DE_SIEMPRE, Cadence.monthly, 2).toString()).toBe('2026-12-01');
      expect(nextStart(DE_SIEMPRE, Cadence.biweekly, 1).toString()).toBe('2026-10-29');
      expect(nextStart(DE_SIEMPRE, Cadence.weekly, 1).toString()).toBe('2026-10-22');
      expect(nextStart(DE_SIEMPRE, Cadence.weekly, 0).toString()).toBe('2026-10-15');
    });

    it('y el valor por omisión es la ventana apagada', () => {
      // La firma tiene el suelo al final y con valor por omisión, así que cualquier llamada que
      // no lo pase —y las hay en pruebas y en el dominio— se comporta como antes.
      for (const cadence of [Cadence.monthly, Cadence.biweekly, Cadence.weekly]) {
        expect(nextStart(FIN_DE_MES, cadence, 1, 0).toString()).toBe(
          nextStart(FIN_DE_MES, cadence, 1).toString(),
        );
      }
    });

    it('a mitad de mes el suelo no mueve nada, que es el caso de casi todas las juntas', () => {
      // 16 días de ventana: cualquier suelo razonable ya se cumple sin desplazar.
      expect(MITAD_DE_MES.daysUntil(LocalDate.parse('2026-12-01'))).toBe(16);

      for (const suelo of [0, 1, 7, 14, 16]) {
        expect(nextStart(MITAD_DE_MES, Cadence.monthly, 1, suelo).toString()).toBe('2026-12-01');
      }
    });
  });
});
