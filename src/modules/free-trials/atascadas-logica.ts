/**
 * Pruebas gratuitas atascadas (investigación 2026-12-03, A2). Lógica pura.
 *
 *  - sin_instalar: agendada y su fecha pasó hace más de un día sin instalarse.
 *  - sin_decision: instalada con los días de prueba vencidos (o ya «caducada»)
 *    y sin «se la queda / no se la queda».
 *  - borrador_viejo: pedida (borrador) hace más de DIAS_BORRADOR_VIEJO y sin agendar.
 */

export type MotivoAtasco = "sin_instalar" | "sin_decision" | "borrador_viejo";

/** [decide] Dos semanas sin agendar = borrador viejo. */
export const DIAS_BORRADOR_VIEJO = 14;
/** [decide] Un día de margen tras la fecha agendada (el técnico pudo cerrarla tarde). */
const MARGEN_SIN_INSTALAR_MS = 24 * 3600 * 1000;
const DIA_MS = 86_400_000;

export interface PruebaParaAtasco {
  status: string;
  created_at: string;
  scheduled_at: string | null;
  expires_at: string | null;
  decided_outcome: string | null;
}

export function motivoAtasco(p: PruebaParaAtasco, ahora: Date = new Date()): MotivoAtasco | null {
  const t = ahora.getTime();
  if (p.decided_outcome) return null;
  if (p.status === "scheduled") {
    if (!p.scheduled_at) return null;
    return new Date(p.scheduled_at).getTime() < t - MARGEN_SIN_INSTALAR_MS ? "sin_instalar" : null;
  }
  if (p.status === "installed") {
    if (!p.expires_at) return null;
    return new Date(p.expires_at).getTime() < t ? "sin_decision" : null;
  }
  if (p.status === "expired") return "sin_decision";
  if (p.status === "draft") {
    return new Date(p.created_at).getTime() < t - DIAS_BORRADOR_VIEJO * DIA_MS ? "borrador_viejo" : null;
  }
  return null;
}

/** Días que lleva atascada (desde la fecha que la atascó). */
export function diasAtascada(p: PruebaParaAtasco, motivo: MotivoAtasco, ahora: Date = new Date()): number {
  const ref =
    motivo === "sin_instalar" ? p.scheduled_at : motivo === "sin_decision" ? p.expires_at : p.created_at;
  if (!ref) return 0;
  return Math.max(0, Math.floor((ahora.getTime() - new Date(ref).getTime()) / DIA_MS));
}

export const TITULO_MOTIVO: Record<MotivoAtasco, string> = {
  sin_instalar: "Agendadas y sin instalar",
  sin_decision: "Terminadas sin decisión",
  borrador_viejo: "Pedidas y sin agendar",
};

/** Estados desde los que se puede cerrar una prueba sin venta en lote. */
export const ESTADOS_CERRABLES = ["draft", "scheduled", "installed", "expired"] as const;

/** Estados que se pueden devolver a «por agendar» (sin equipo en casa del cliente). */
export const ESTADOS_REAGENDABLES = ["scheduled"] as const;

/** Oficina que limpia: admin y directores (comercial y técnico). Nunca el técnico ni el comercial. */
export function puedeLimpiarPruebas(s: { is_superadmin: boolean; roles: string[] }): boolean {
  return (
    s.is_superadmin ||
    s.roles.includes("company_admin") ||
    s.roles.includes("technical_director") ||
    s.roles.includes("commercial_director")
  );
}

/** Motivo guardado en la prueba: «Archivada: …» si no se toca el lead. */
export function textoMotivoCierre(motivo: string, archivar: boolean): string {
  const m = motivo.trim().slice(0, 300);
  return archivar ? `Archivada: ${m}` : m;
}

/** Devolver a por agendar NO vale si ya está instalada (hay equipo en casa del cliente). */
export function sePuedeReagendar(status: string): boolean {
  return (ESTADOS_REAGENDABLES as readonly string[]).includes(status);
}
