/**
 * ¿Se puede cambiar la periodicidad de mantenimiento del contrato desde el
 * parte de una instalación? (auditoría 2026-12-03, I1)
 *
 * - Instalación abierta: sí (el asignado ya se comprobó antes).
 * - Instalación cerrada o cancelada: solo nivel 1/2. Si los valores no
 *   cambian, «sin_cambios» (reintento inocuo del técnico).
 */
export type PermisoPeriodicidad = "permitido" | "sin_cambios" | "denegado";

export function puedeCambiarPeriodicidad(input: {
  estadoInstalacion: string | null;
  esNivel12: boolean;
  actual: { periodicidad: number | null; meses: number | null } | null;
  nuevo: { periodicidad: number; meses: number };
}): PermisoPeriodicidad {
  const cerrada =
    input.estadoInstalacion === "completed" || input.estadoInstalacion === "cancelled";
  if (!cerrada || input.esNivel12) return "permitido";
  if (
    input.actual &&
    input.actual.periodicidad === input.nuevo.periodicidad &&
    input.actual.meses === input.nuevo.meses
  ) {
    return "sin_cambios";
  }
  return "denegado";
}
