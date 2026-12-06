/**
 * Cita de mantenimiento: visita (maintenance_jobs) ↔ agenda (agenda_events)
 * (superauditoría 2026-12-03, I3). Lógica pura, sin BD, para poder probarla.
 *
 * Por qué: la cita vive en dos sitios. `maintenance_jobs` (scheduled_at,
 * technician_user_id) manda en el correo al cliente, el «mañana» del técnico
 * y el parte; `agenda_events` (starts_at, assigned_user_id) es lo que se ve en
 * la agenda, y un evento real OCULTA la visita leída de la tabla. Mover o
 * reasignar en un sitio dejaba el otro con la fecha o el técnico viejos.
 */

import { reinicioAvisosCliente } from "./aviso-cliente-fecha";

export interface CambioCita {
  /** Nuevo instante (ISO con zona). `undefined` = no cambia. */
  scheduledAt?: string;
  /** Nuevo técnico. `undefined` = no cambia; `null` = sin técnico. */
  technicianId?: string | null;
}

/** Estados de visita que ya no se tocan. */
const VISITA_CERRADA = new Set(["completed", "cancelled"]);
/** Estados de evento de agenda que ya no se tocan. */
const EVENTO_CERRADO = new Set(["completed", "cancelled", "no_show"]);

export function hayCambio(c: CambioCita): boolean {
  return c.scheduledAt !== undefined || c.technicianId !== undefined;
}

/** Parche para la visita, o null si no hay que tocarla. */
export function parcheVisita(
  visita: { status: string | null; scheduled_at: string | null; technician_user_id: string | null },
  c: CambioCita,
): Record<string, unknown> | null {
  if (!visita.status || VISITA_CERRADA.has(visita.status)) return null;
  const p: Record<string, unknown> = {};
  if (c.scheduledAt !== undefined && !mismoInstante(visita.scheduled_at, c.scheduledAt)) {
    p.scheduled_at = new Date(c.scheduledAt).toISOString();
    // Cambia de día: el cliente tiene que recibir el aviso con la fecha nueva.
    Object.assign(p, reinicioAvisosCliente(visita.scheduled_at, p.scheduled_at as string));
  }
  if (c.technicianId !== undefined && (visita.technician_user_id ?? null) !== c.technicianId) {
    p.technician_user_id = c.technicianId;
  }
  return Object.keys(p).length > 0 ? p : null;
}

/**
 * Parche para un evento de agenda, o null si no hay que tocarlo. Al mover
 * conserva la duración (ends_at − starts_at), como el arrastre de la agenda.
 */
export function parcheEvento(
  evento: {
    status: string | null;
    starts_at: string;
    ends_at: string | null;
    assigned_user_id: string | null;
  },
  c: CambioCita,
): Record<string, unknown> | null {
  if (evento.status && EVENTO_CERRADO.has(evento.status)) return null;
  const p: Record<string, unknown> = {};
  if (c.scheduledAt !== undefined && !mismoInstante(evento.starts_at, c.scheduledAt)) {
    const nuevo = new Date(c.scheduledAt);
    if (!isNaN(nuevo.getTime())) {
      p.starts_at = nuevo.toISOString();
      if (evento.ends_at) {
        const dur = new Date(evento.ends_at).getTime() - new Date(evento.starts_at).getTime();
        p.ends_at = new Date(nuevo.getTime() + Math.max(0, dur)).toISOString();
      }
    }
  }
  if (c.technicianId !== undefined && (evento.assigned_user_id ?? null) !== c.technicianId) {
    p.assigned_user_id = c.technicianId;
  }
  return Object.keys(p).length > 0 ? p : null;
}

function mismoInstante(a: string | null, b: string): boolean {
  if (!a) return false;
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  return !isNaN(ta) && ta === tb;
}
