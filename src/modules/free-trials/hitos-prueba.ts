/**
 * Hitos de una prueba gratuita (investigación 2026-12-03, D2; superauditoría
 * M4). Lógica pura, sin BD.
 *
 * Antes el cron mandaba CADA DÍA «terminada sin decidir», «instalación sin
 * hacer» y «contrato sin firmar» (una misma prueba llegó a 18 avisos). Ahora
 * cada hito se avisa UNA sola vez y solo al comercial dueño, nada al cliente:
 *
 *   · bienvenida   → instalada, primera mitad de la prueba;
 *   · mitad        → instalada, desde la mitad (pruebas de 4 días o más);
 *   · decisión     → instalada, último día (o plazo cumplido);
 *   · sin decidir  → terminada (expired) sin decidir: comercial y admin;
 *   · agendada sin hacer → la fecha de instalación pasó: admin y dirección
 *                    técnica (es trabajo de oficina, no del comercial).
 *
 * Solo se avisa el hito EN EL QUE ESTÁ la prueba: si una prueba ya va por la
 * mitad cuando arranca esto, no se le manda la bienvenida con retraso.
 */
import { diasRestantesPrueba, fechaMadrid } from "@/modules/leads/prueba-lead";

export type HitoPrueba = "bienvenida" | "mitad" | "decision" | "sin_decidir" | "agendada_sin_hacer";

export const KIND_HITO: Record<HitoPrueba, string> = {
  // El mismo kind que el aviso que sale al instalar: si ya salió, no se repite.
  bienvenida: "free_trial.installed",
  mitad: "free_trial.midpoint",
  decision: "free_trial.last_day",
  sin_decidir: "free_trial.pending_decision",
  agendada_sin_hacer: "free_trial.install_overdue",
};

export const KIND_CONTRATO_SIN_FIRMAR = "contract.unsigned_from_trial";

/** Duración mínima para que tenga sentido el aviso de mitad. */
export const DURACION_MINIMA_MITAD = 4;

export interface PruebaHito {
  status: string;
  installed_at: string | null;
  duration_days: number | null;
  scheduled_at: string | null;
}

export function hitoActual(p: PruebaHito, ahora: Date = new Date()): HitoPrueba | null {
  if (p.status === "installed") {
    const restantes = diasRestantesPrueba(p.installed_at, p.duration_days, ahora);
    if (restantes === null) return null;
    if (restantes <= 0) return "decision";
    const duracion = Number(p.duration_days) || 0;
    const transcurridos = duracion - restantes;
    if (duracion >= DURACION_MINIMA_MITAD && transcurridos >= Math.ceil(duracion / 2)) return "mitad";
    return "bienvenida";
  }
  if (p.status === "expired") return "sin_decidir";
  if (p.status === "scheduled" && p.scheduled_at && fechaMadrid(p.scheduled_at) < fechaMadrid(ahora)) {
    return "agendada_sin_hacer";
  }
  return null;
}

/** Clave de idempotencia «kind|prueba». */
export function claveAviso(kind: string, subjectId: string): string {
  return `${kind}|${subjectId}`;
}

/** Destinatarios del hito: comercial, roles de oficina o ambos. */
export function destinoHito(h: HitoPrueba): { comercial: boolean; roles: string[] } {
  switch (h) {
    case "sin_decidir":
      return { comercial: true, roles: ["company_admin"] };
    case "agendada_sin_hacer":
      return { comercial: false, roles: ["company_admin", "technical_director"] };
    default:
      return { comercial: true, roles: [] };
  }
}
