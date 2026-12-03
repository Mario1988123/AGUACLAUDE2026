/**
 * Avisos de visitas de mantenimiento al cliente y a la oficina
 * (superauditoría 2026-12-03, I2). Lógica pura, sin BD.
 *
 *  - Al cliente (confirmación a 14 días y víspera) SOLO se le escribe si la
 *    visita tiene técnico asignado. Antes se le escribía «Nuestro técnico» con
 *    visitas sin asignar, y si nadie la asignaba no iba nadie.
 *  - Sin técnico: en su lugar, un aviso a administración y dirección técnica
 *    («Visita del <fecha> sin técnico asignado»), una sola vez por visita.
 *  - Vencidas sin cerrar: un aviso a administración, una sola vez por visita.
 */
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";

export const KIND_SIN_TECNICO = "maintenance.sin_tecnico";
export const KIND_VENCIDA = "maintenance.vencida";

/** Roles que reciben los avisos de la oficina. */
export const ROLES_OFICINA_MANT = ["company_admin", "technical_director"];

/** Estados de una visita que aún no se ha cerrado ni cancelado. */
export const ESTADOS_SIN_CERRAR = [
  "preprogrammed",
  "needs_callback",
  "scheduled",
  "in_progress",
  "rescheduled",
];

export type DestinoRecordatorio = "cliente" | "oficina_sin_tecnico";

/** ¿A quién va el recordatorio de una visita confirmada? */
export function destinoRecordatorio(job: { technician_user_id: string | null }): DestinoRecordatorio {
  return job.technician_user_id ? "cliente" : "oficina_sin_tecnico";
}

/** «12/12/2026» en hora de Madrid. */
export function fechaCortaMadrid(instante: string | Date): string {
  const [y, m, d] = claveDiaMadrid(instante).split("-");
  return `${d}/${m}/${y}`;
}

export function tituloSinTecnico(scheduledAt: string): string {
  return `Visita del ${fechaCortaMadrid(scheduledAt)} sin técnico asignado`;
}

export function tituloVencida(scheduledAt: string): string {
  return `Visita del ${fechaCortaMadrid(scheduledAt)} vencida sin cerrar`;
}

/** Ids de visita que aún no tienen su aviso (una sola vez por visita). */
export function pendientesDeAviso(ids: string[], yaAvisados: Iterable<string | null>): string[] {
  const ya = new Set(yaAvisados);
  return Array.from(new Set(ids)).filter((id) => !ya.has(id));
}
