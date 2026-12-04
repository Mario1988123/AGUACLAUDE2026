/**
 * Estado del fichaje de hoy y acciones posibles (investigación 2026-12-03, A7).
 *
 * Lógica pura, sin BD: la usan el widget de la cabecera, la página /fichajes/fichar
 * y la validación del servidor (punchKindAction). Así el botón solo ofrece lo que
 * el servidor va a aceptar y no salen errores como «Ya fichaste entrada hoy» por
 * pulsar una acción que no tocaba.
 *
 * Regla de negocio (la de siempre): una jornada al día = 1 entrada + descansos
 * + 1 salida. No se reabre tras cerrar.
 */

export type TipoFichaje = "clock_in" | "clock_out" | "break_start" | "break_end";

/** fuera = sin fichar hoy · cerrada = ya fichó la salida hoy. */
export type EstadoFichaje = "fuera" | "en_jornada" | "en_descanso" | "cerrada";

export interface FichajeHoy {
  punch_kind: TipoFichaje;
  punched_at: string;
}

function ordenados(fichajes: FichajeHoy[]): FichajeHoy[] {
  return [...fichajes].sort((a, b) => a.punched_at.localeCompare(b.punched_at));
}

/**
 * Estado actual a partir de los fichajes de hoy (en cualquier orden).
 * `desde` = primera entrada (en jornada) o inicio del descanso abierto.
 */
export function estadoDeFichajes(fichajes: FichajeHoy[]): {
  estado: EstadoFichaje;
  desde?: string;
} {
  const lista = ordenados(fichajes);
  if (lista.length === 0) return { estado: "fuera" };
  if (lista.some((p) => p.punch_kind === "clock_out")) {
    return { estado: "cerrada", desde: lista.find((p) => p.punch_kind === "clock_out")?.punched_at };
  }
  const ultimo = lista[lista.length - 1]!;
  if (ultimo.punch_kind === "break_start") return { estado: "en_descanso", desde: ultimo.punched_at };
  const entrada = lista.find((p) => p.punch_kind === "clock_in");
  if (!entrada) return { estado: "fuera" };
  return { estado: "en_jornada", desde: entrada.punched_at };
}

/** Acciones que el servidor aceptará en cada estado. */
export function accionesPosibles(estado: EstadoFichaje): TipoFichaje[] {
  switch (estado) {
    case "fuera":
      return ["clock_in"];
    case "en_jornada":
      return ["break_start", "clock_out"];
    case "en_descanso":
      return ["break_end"];
    case "cerrada":
      return [];
  }
}

/**
 * Motivo por el que NO se puede fichar `tipo` con los fichajes de hoy, o null
 * si se puede. Mismos textos que devolvía punchKindAction (paridad).
 */
export function motivoFichajeNoValido(tipo: TipoFichaje, fichajes: FichajeHoy[]): string | null {
  const lista = ordenados(fichajes);
  const hayEntrada = lista.some((p) => p.punch_kind === "clock_in");
  const haySalida = lista.some((p) => p.punch_kind === "clock_out");
  const ultimo = lista[lista.length - 1]?.punch_kind ?? null;
  if (tipo === "clock_in") {
    if (hayEntrada) return "Ya fichaste entrada hoy. No puedes abrir otra jornada en el mismo día.";
  } else if (tipo === "clock_out") {
    if (!hayEntrada) return "No has fichado entrada hoy. Ficha primero la entrada.";
    if (haySalida) return "Ya fichaste salida hoy.";
    if (ultimo === "break_start") return "Estás en descanso. Reanuda antes de fichar la salida.";
  } else if (tipo === "break_start") {
    if (!hayEntrada) return "Ficha entrada antes de iniciar un descanso.";
    if (haySalida) return "La jornada ya está cerrada.";
    if (ultimo === "break_start") return "Ya estás en descanso. Reanuda primero.";
  } else if (tipo === "break_end") {
    if (ultimo !== "break_start") return "No hay un descanso abierto que reanudar.";
  }
  return null;
}

/** Estado interno → el de ClockExtended (compatibilidad con el widget). */
export function estadoParaReloj(estado: EstadoFichaje): "working" | "stopped" | "on_break" | "finished" {
  switch (estado) {
    case "en_jornada":
      return "working";
    case "en_descanso":
      return "on_break";
    case "cerrada":
      return "finished";
    default:
      return "stopped";
  }
}
