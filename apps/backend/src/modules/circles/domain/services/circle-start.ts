import { LocalDate } from '../../../../shared/domain/value-objects/local-date';
import { type Cadence } from '../value-objects/cadence';

/**
 * Cuántos pasos de más se admiten buscando la ventana mínima. La validación de entorno acota la
 * ventana a 28 días y el ciclo más corto es de 7, así que tres pasos siempre bastan; el cuarto
 * está para que un valor imposible dé una junta con arranque tardío en vez de un bucle infinito.
 */
const MAX_EXTRA_STEPS = 4;

/** El arranque que cae por calendario, sin mirar la ventana de captación. */
function stepStart(today: LocalDate, cadence: Cadence, steps: number): LocalDate {
  if (cadence.isMonthly()) return LocalDate.of(today.period.addMonths(steps), 1);
  return cadence.advance(today, steps);
}

/**
 * Cuándo arranca una junta nueva: `steps` pasos de su cadencia contados desde `today`
 * (COPAYNI-114), desplazada si así no le quedara ventana para reunir gente (COPAYNI-149).
 *
 * El desplazamiento se expresa en la unidad de la cadencia, no en meses. Un mes de espera para
 * una junta semanal no tiene sentido: la junta entera dura cuatro semanas, así que esperar un mes
 * para empezar es esperar más que lo que dura. Con `CIRCLE_START_OFFSET_MONTHS = 1`, una mensual
 * empieza el mes que viene —como hasta ahora— y una semanal, la semana que viene.
 *
 * En cadencia mensual se devuelve el **día 1** del mes que toca, que es la invariante del dominio
 * (COPAYNI-108) y la fecha de arranque de todos los círculos que existen. En las demás, el día que
 * cae por calendario, porque arrancan cualquier día.
 *
 * ## La ventana de captación (COPAYNI-149)
 *
 * Una junta admite miembros mientras su arranque sea posterior a hoy, así que los pasos contados
 * desde hoy le dan una ventana que depende del día en que se creó. En mensual eso era un defecto
 * medible: creada el 2 de noviembre admitía gente 28 días; creada el 30 de noviembre arrancaba el
 * 1 de diciembre **igual**, y dejaba de admitir a medianoche. Una junta creada a fin de mes nacía
 * condenada, y nada se lo decía a nadie.
 *
 * `minJoinWindowDays` es el suelo de esa ventana: si el arranque que toca no lo alcanza, se
 * desplaza un paso más —de la cadencia, no un mes— hasta alcanzarlo. Cero lo deja apagado y
 * devuelve exactamente la fecha de antes, que es el comportamiento con el que la clave nace
 * mientras negocio no fija el valor.
 *
 * La ventana se mide en **días de calendario y no en pasos de la cadencia**, a propósito: lo que
 * hace falta es tiempo real para que seis o diez personas encuentren la junta y entren, y eso no
 * cambia porque luego vayan a pagar cada semana o cada mes. Lo que sí se expresa en la unidad de
 * la cadencia es el desplazamiento, que es lo que el dominio ya hacía.
 *
 * Cuenta el día de hoy: con una ventana de 1 la junta que arranca mañana vale, porque hoy todavía
 * se puede entrar. Es la misma cuenta que hace el filtro de `joinable()`, `starts_on > hoy`, y
 * tenía que serlo: si aquí se midiera de otra manera, el suelo garantizado no sería el que la
 * consulta aplica.
 */
export function nextStart(
  today: LocalDate,
  cadence: Cadence,
  steps: number,
  minJoinWindowDays = 0,
): LocalDate {
  const start = stepStart(today, cadence, steps);
  if (minJoinWindowDays <= 0) return start;
  for (let extra = 0; extra <= MAX_EXTRA_STEPS; extra += 1) {
    const candidate = stepStart(today, cadence, steps + extra);
    if (today.daysUntil(candidate) >= minJoinWindowDays) return candidate;
  }
  return stepStart(today, cadence, steps + MAX_EXTRA_STEPS);
}
