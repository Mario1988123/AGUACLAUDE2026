// Sin "use server": solo la llama el cron horario.
import "server-only";

import type { EmpresasEnServicio } from "@/shared/lib/empresas/en-servicio";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { notify } from "@/modules/notifications/notifier";
import { claveDiaMadrid, rangoDiaMadridUtc, sumarDiasClave } from "@/modules/scheduling/fechas-madrid";
import { calcularSugerencia } from "./carga-sugerida-datos";
import {
  HORA_RECORDATORIO_HOY,
  horaDeRecordatorio,
  momentoRecordatorio,
  textoCarga,
} from "./recordatorio-carga-logica";

const KIND = { hoy: "loading.recordatorio_hoy", manana: "loading.recordatorio_manana" } as const;

/**
 * Recordatorio de carga (respuesta 3 de Mario, 2026-12-02). Lo que ya había:
 *  - «Mi furgoneta» calcula la carga sugerida si el técnico la pide.
 *  - A las 16:00 se genera la orden SOLO para quien la tiene en automático y
 *    carga por la tarde (`auto-loading.ts`).
 *  - Al fichar, aviso «Tienes carga pendiente» SOLO si hay órdenes abiertas.
 * Nadie más recibía nada. Esto avisa a TODO técnico con instalaciones:
 *  - a las 7:00, lo que tiene que cargar para las de hoy;
 *  - la víspera, en cuanto cierra su última tarea del día (o a las 20:00),
 *    lo que tiene que cargar para las de mañana.
 * Solo avisa (no crea órdenes ni mueve stock). Una vez por técnico, día y
 * tipo. Sin furgoneta o sin nada que cargar, no avisa.
 */
export async function recordatoriosCargaFurgoneta(
  enServicio: EmpresasEnServicio,
  hora: number,
  ahora: Date = new Date(),
): Promise<{ tecnicos: number; avisos: number; errores: number }> {
  const stats = { tecnicos: 0, avisos: 0, errores: 0 };
  if (enServicio.ids.length === 0 || !horaDeRecordatorio(hora)) return stats;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const hoy = claveDiaMadrid(ahora);
  const esManana = hora !== HORA_RECORDATORIO_HOY;
  const dia = esManana ? sumarDiasClave(hoy, 1) : hoy;
  const { desde, hasta } = rangoDiaMadridUtc(dia);
  const { data, error } = await admin
    .from("installations")
    .select("company_id, installer_user_id")
    .in("company_id", enServicio.ids)
    .in("kind", ["normal", "free_trial"])
    .eq("status", "scheduled")
    .not("installer_user_id", "is", null)
    .gte("scheduled_at", desde)
    .lt("scheduled_at", hasta)
    .is("deleted_at", null)
    .limit(2000);
  if (error) throw new Error(error.message);
  const tecnicos = new Map<string, { company_id: string; user_id: string }>();
  for (const r of (data ?? []) as Array<{ company_id: string; installer_user_id: string }>) {
    tecnicos.set(`${r.company_id}:${r.installer_user_id}`, {
      company_id: r.company_id,
      user_id: r.installer_user_id,
    });
  }

  const inicioHoy = rangoDiaMadridUtc(hoy);
  for (const t of tecnicos.values()) {
    stats.tecnicos += 1;
    try {
      const quedan = esManana ? await quedanTareasHoy(admin, t, inicioHoy) : false;
      const momento = momentoRecordatorio(hora, quedan);
      if (!momento) continue;
      const kind = KIND[momento];
      // Una vez al día por tipo. La víspera, tampoco si a las 16:00 ya le
      // llegó «Tu carga para mañana» (carga automática).
      const kinds = momento === "manana" ? [kind, "loading.suggested"] : [kind];
      const { count } = await admin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("company_id", t.company_id)
        .eq("recipient_user_id", t.user_id)
        .in("kind", kinds)
        .gte("created_at", inicioHoy.desde);
      if ((count ?? 0) > 0) continue;

      const s = await calcularSugerencia(admin, t.company_id, t.user_id, dia);
      if ("error" in s) continue;
      const lineas = s.lineas.filter((l) => l.aCargar > 0);
      if (lineas.length === 0) continue;
      await notify({
        company_id: t.company_id,
        recipient_user_id: t.user_id,
        kind,
        severity: "info",
        title: momento === "hoy" ? "Antes de salir: carga la furgoneta" : "Carga para mañana",
        body: `${textoCarga(lineas)}. Lo tienes en Mi furgoneta.`,
        action_url: "/mi-furgoneta",
      });
      stats.avisos += 1;
    } catch (e) {
      console.error("[recordatoriosCargaFurgoneta]", t.company_id, t.user_id, e);
      stats.errores += 1;
    }
  }
  return stats;
}

async function quedanTareasHoy(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  t: { company_id: string; user_id: string },
  hoy: { desde: string; hasta: string },
): Promise<boolean> {
  const [i, m] = await Promise.all([
    admin
      .from("installations")
      .select("id", { count: "exact", head: true })
      .eq("company_id", t.company_id)
      .eq("installer_user_id", t.user_id)
      .in("status", ["scheduled", "in_progress", "paused"])
      .gte("scheduled_at", hoy.desde)
      .lt("scheduled_at", hoy.hasta)
      .is("deleted_at", null),
    admin
      .from("maintenance_jobs")
      .select("id", { count: "exact", head: true })
      .eq("company_id", t.company_id)
      .eq("technician_user_id", t.user_id)
      .in("status", ["scheduled", "in_progress"])
      .gte("scheduled_at", hoy.desde)
      .lt("scheduled_at", hoy.hasta),
  ]);
  // Si no se puede leer, se supone que le queda trabajo (avisará a las 20).
  if (i.error || m.error) return true;
  return (i.count ?? 0) + (m.count ?? 0) > 0;
}
