/**
 * Recordatorio de carga de furgoneta (respuesta 3 de Mario, 2026-12-02):
 * «el día de antes al acabar y/o la mañana siguiente antes de empezar, la app
 * le dice al técnico qué tiene que cargar». Lógica pura, sin BD.
 */

/** Hora de Madrid del aviso de primera hora (carga para HOY). */
export const HORA_RECORDATORIO_HOY = 7;
/** Desde esta hora se mira si ya acabó su última tarea (carga para MAÑANA). */
export const HORA_VISPERA_DESDE = 14;
/** A esta hora se avisa aunque le quede trabajo abierto: último intento. */
export const HORA_VISPERA_TOPE = 20;

export type MomentoRecordatorio = "hoy" | "manana" | null;

/** ¿La pasada del cron de esta hora puede avisar de algo? */
export function horaDeRecordatorio(hora: number): boolean {
  return hora === HORA_RECORDATORIO_HOY || (hora >= HORA_VISPERA_DESDE && hora <= HORA_VISPERA_TOPE);
}

/**
 * ¿Toca avisar a este técnico en esta pasada del cron horario?
 *  - A las 7: carga de hoy.
 *  - De 14 a 20: carga de mañana en cuanto no le quede trabajo de hoy por
 *    cerrar; a las 20, aunque le quede.
 */
export function momentoRecordatorio(hora: number, quedanTareasHoy: boolean): MomentoRecordatorio {
  if (hora === HORA_RECORDATORIO_HOY) return "hoy";
  if (hora < HORA_VISPERA_DESDE || hora > HORA_VISPERA_TOPE) return null;
  if (!quedanTareasHoy || hora === HORA_VISPERA_TOPE) return "manana";
  return null;
}

/** «2 × Ósmosis X, 1 × Filtro Y y 3 más». */
export function textoCarga(lineas: Array<{ nombre: string; aCargar: number }>, max = 4): string {
  const conAlgo = lineas.filter((l) => l.aCargar > 0);
  const vistas = conAlgo.slice(0, max).map((l) => `${l.aCargar} × ${l.nombre}`);
  const resto = conAlgo.length - vistas.length;
  return resto > 0 ? `${vistas.join(", ")} y ${resto} más` : vistas.join(", ");
}
