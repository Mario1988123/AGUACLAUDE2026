/**
 * Aviso al admin de las pruebas gratuitas atascadas (Mario 2026-12-04).
 * Lógica pura. «Atascada» = la misma definición que /pruebas-gratuitas/atascadas
 * (`motivoAtasco` en atascadas-logica.ts).
 *
 * Para no repetir lo mismo cada mañana: se avisa cuando el número CAMBIA
 * respecto al último aviso, o una vez a la semana si sigue igual. Con cero no
 * se avisa.
 */

export const KIND_PRUEBAS_ATASCADAS = "free_trial.stuck_summary";
/** Evento de empresa que guarda el último número avisado (para comparar). */
export const KIND_EVENTO_ATASCADAS_AVISADAS = "free_trial.stuck_notified";
/** [decide] Si el número no cambia, se recuerda una vez por semana. */
export const DIAS_RECORDATORIO_ATASCADAS = 7;
export const URL_PRUEBAS_ATASCADAS = "/pruebas-gratuitas/atascadas";

const DIA_MS = 86_400_000;

export interface UltimoAvisoAtascadas {
  numero: number;
  fecha: string;
}

export function tocaAvisarAtascadas(
  actual: number,
  ultimo: UltimoAvisoAtascadas | null,
  ahora: Date = new Date(),
): boolean {
  if (!Number.isFinite(actual) || actual <= 0) return false;
  if (!ultimo) return true;
  if (ultimo.numero !== actual) return true;
  const t = new Date(ultimo.fecha).getTime();
  if (!Number.isFinite(t)) return true;
  // Medio día de margen: el cron de las 8:00 no siempre cae al mismo minuto.
  return ahora.getTime() - t >= DIAS_RECORDATORIO_ATASCADAS * DIA_MS - DIA_MS / 2;
}

export function textoAvisoAtascadas(
  actual: number,
  anterior: number | null,
): { title: string; body: string } {
  const title =
    actual === 1 ? "1 prueba gratuita atascada" : `${actual} pruebas gratuitas atascadas`;
  let cambio = "";
  if (anterior !== null && anterior !== actual) {
    cambio = actual > anterior ? ` (antes ${anterior}, han subido).` : ` (antes ${anterior}, han bajado).`;
  }
  const body =
    `Agendadas sin instalar, terminadas sin decisión o pedidas sin agendar${cambio || "."}` +
    " Ciérralas, reagéndalas o decide si se la queda.";
  return { title, body };
}
