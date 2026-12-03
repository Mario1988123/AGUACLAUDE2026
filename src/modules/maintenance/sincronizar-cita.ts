import "server-only";

// Sin "use server": función interna que llaman las acciones de mantenimiento,
// de agenda, de rutas y la reprogramación pública con el admin client. Como
// server action quedaría invocable desde el navegador con cualquier id.

import { hayCambio, parcheEvento, parcheVisita, type CambioCita } from "./sincronizar-cita-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/**
 * Única función de sincronización de la cita de un mantenimiento
 * (superauditoría 2026-12-03, I3). Se llama DESPUÉS de mover o reasignar en
 * cualquiera de los dos sitios y deja los dos iguales:
 *   · la visita (`maintenance_jobs.scheduled_at` / `technician_user_id`), si
 *     sigue viva;
 *   · sus eventos de agenda (`subject_type = 'maintenance'`), si siguen
 *     abiertos, conservando su duración.
 * Lo que ya tiene el valor nuevo no se toca, así que da igual desde qué lado
 * se llame. Filtra siempre por empresa (admin client salta RLS). No lanza: un
 * fallo aquí no debe deshacer el cambio que ya hizo el usuario; se registra.
 */
export async function sincronizarCitaMantenimiento(
  admin: Admin,
  companyId: string,
  jobId: string,
  cambio: CambioCita,
): Promise<void> {
  if (!hayCambio(cambio)) return;
  try {
    const { data: job, error: errJob } = await admin
      .from("maintenance_jobs")
      .select("id, status, scheduled_at, technician_user_id")
      .eq("id", jobId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (errJob) throw new Error(errJob.message);
    if (!job) return;
    const pv = parcheVisita(
      job as { status: string | null; scheduled_at: string | null; technician_user_id: string | null },
      cambio,
    );
    if (pv) {
      const { error } = await admin
        .from("maintenance_jobs")
        .update(pv)
        .eq("id", jobId)
        .eq("company_id", companyId);
      if (error) throw new Error(error.message);
    }

    const { data: eventos, error: errEv } = await admin
      .from("agenda_events")
      .select("id, status, starts_at, ends_at, assigned_user_id")
      .eq("company_id", companyId)
      .eq("subject_type", "maintenance")
      .eq("subject_id", jobId)
      .is("deleted_at", null);
    if (errEv) throw new Error(errEv.message);
    for (const ev of (eventos ?? []) as Array<{
      id: string;
      status: string | null;
      starts_at: string;
      ends_at: string | null;
      assigned_user_id: string | null;
    }>) {
      const pe = parcheEvento(ev, cambio);
      if (!pe) continue;
      const { error } = await admin
        .from("agenda_events")
        .update(pe)
        .eq("id", ev.id)
        .eq("company_id", companyId);
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    console.error("[mantenimiento] sincronizarCitaMantenimiento:", jobId, e);
  }
}

/**
 * Atajo para quien mueve un evento de agenda sin saber de qué es (ordenar la
 * ruta del día): si el evento es de un mantenimiento, sincroniza su visita.
 */
export async function sincronizarCitaDesdeEvento(
  admin: Admin,
  companyId: string,
  eventId: string,
  cambio: CambioCita,
): Promise<void> {
  try {
    const { data } = await admin
      .from("agenda_events")
      .select("subject_type, subject_id")
      .eq("id", eventId)
      .eq("company_id", companyId)
      .maybeSingle();
    const ev = data as { subject_type: string | null; subject_id: string | null } | null;
    if (ev?.subject_type !== "maintenance" || !ev.subject_id) return;
    await sincronizarCitaMantenimiento(admin, companyId, ev.subject_id, cambio);
  } catch (e) {
    console.error("[mantenimiento] sincronizarCitaDesdeEvento:", eventId, e);
  }
}
