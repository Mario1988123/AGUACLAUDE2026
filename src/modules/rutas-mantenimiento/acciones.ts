"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { puedeAsignarTecnicoMant } from "@/shared/lib/auth/role-scope";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { listInstallers } from "@/modules/agenda/actions";
import { sincronizarCitaMantenimiento } from "@/modules/maintenance/sincronizar-cita";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import {
  ESTADOS_ASIGNABLES,
  MAX_SELECCION_LOTE,
  clasificarParaAsignar,
  textoAvisoLote,
  type MotivoOmitida,
} from "./logica";

const entrada = z.object({
  ids: z
    .array(z.string().uuid())
    .min(1, "No hay visitas seleccionadas")
    .max(MAX_SELECCION_LOTE, `Como mucho ${MAX_SELECCION_LOTE} visitas de una vez`),
  tecnicoId: z.string().uuid("Técnico no válido"),
});

/** Sincronizaciones de agenda a la vez (cada una son 2-3 consultas). */
const CONCURRENCIA_SYNC = 10;

function fechaCorta(iso: string): string {
  const [y, m, d] = claveDiaMadrid(iso).split("-");
  return `${d}-${m}-${y}`;
}

/**
 * Asigna un técnico a varias visitas de mantenimiento de una vez (fase 1 del
 * planificador de rutas). Mismos efectos que `reassignMaintenanceAction`
 * visita a visita —técnico en la visita, `sincronizarCitaMantenimiento` para
 * su evento de agenda y un `maintenance.reassigned` en `events`— pero con UN
 * solo aviso al técnico para todo el lote. NO cambia el estado ni la fecha.
 */
export async function asignarTecnicoEnLoteAction(input: {
  ids: string[];
  tecnicoId: string;
}): Promise<
  | { ok: true; asignadas: number; omitidas: { id: string; motivo: MotivoOmitida }[] }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!puedeAsignarTecnicoMant(session) || !session.company_id) {
      return { ok: false, error: "Solo admin o director técnico" };
    }
    const companyId = session.company_id;
    const p = entrada.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos no válidos" };
    const ids = [...new Set(p.data.ids)];
    const tecnicoId = p.data.tecnicoId;

    // El técnico tiene que ser de esta empresa y de los que se pueden asignar
    // (la misma lista que sale en el desplegable de reasignar).
    const tecnicos = await listInstallers();
    if (!tecnicos.some((t) => t.user_id === tecnicoId)) {
      return { ok: false, error: "Ese técnico no está en tu empresa" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: filas, error: errLeer } = await admin
      .from("maintenance_jobs")
      .select("id, status, technician_user_id, scheduled_at")
      .eq("company_id", companyId)
      .in("id", ids);
    if (errLeer) throw new Error(errLeer.message);
    const leidas = (filas ?? []) as {
      id: string;
      status: string;
      technician_user_id: string | null;
      scheduled_at: string | null;
    }[];
    const { aplicables, omitidas } = clasificarParaAsignar(ids, leidas, tecnicoId);
    if (aplicables.length === 0) return { ok: true, asignadas: 0, omitidas };

    // Una sola escritura, con empresa y estado en el filtro (defensa en
    // profundidad: si la visita cambió de estado entre la lectura y aquí,
    // no se toca).
    const { data: escritas, error: errUpd } = await admin
      .from("maintenance_jobs")
      .update({ technician_user_id: tecnicoId })
      .eq("company_id", companyId)
      .in("id", aplicables)
      .in("status", ESTADOS_ASIGNABLES as unknown as string[])
      .select("id");
    if (errUpd) throw new Error(errUpd.message);
    const hechas = new Set(((escritas ?? []) as { id: string }[]).map((r) => r.id));
    for (const id of aplicables) if (!hechas.has(id)) omitidas.push({ id, motivo: "estado" });
    const asignadas = aplicables.filter((id) => hechas.has(id));
    if (asignadas.length === 0) return { ok: true, asignadas: 0, omitidas };

    // Agenda: la misma función que la reasignación individual (no lanza).
    for (let i = 0; i < asignadas.length; i += CONCURRENCIA_SYNC) {
      await Promise.all(
        asignadas
          .slice(i, i + CONCURRENCIA_SYNC)
          .map((id) => sincronizarCitaMantenimiento(admin, companyId, id, { technicianId: tecnicoId })),
      );
    }

    const previa = new Map(leidas.map((f) => [f.id, f]));
    const { error: errEv } = await admin.from("events").insert(
      asignadas.map((id) => ({
        company_id: companyId,
        subject_type: "maintenance",
        subject_id: id,
        kind: "maintenance.reassigned",
        payload: {
          previous_user_id: previa.get(id)?.technician_user_id ?? null,
          new_user_id: tecnicoId,
          lote: true,
          origen: "rutas_mantenimiento",
        },
        actor_user_id: session.user_id,
      })),
    );
    if (errEv) console.error("[rutas-mant] eventos del lote:", errEv.message);

    // Un solo aviso al técnico por todo el lote.
    try {
      const fechas = asignadas
        .map((id) => previa.get(id)?.scheduled_at)
        .filter((x): x is string => !!x)
        .sort();
      const f0 = fechas[0];
      const f1 = fechas[fechas.length - 1];
      const primera = f0 ? fechaCorta(f0) : "—";
      const ultima = f1 ? fechaCorta(f1) : "—";
      const { title, body } = textoAvisoLote(asignadas.length, primera, ultima);
      await admin.from("notifications").insert({
        company_id: companyId,
        recipient_user_id: tecnicoId,
        kind: "maintenance.assigned",
        severity: "info",
        title,
        body,
        subject_type: "maintenance",
        subject_id: asignadas[0],
        action_url: asignadas.length === 1 ? `/mantenimientos/${asignadas[0]}` : "/mantenimientos",
      });
    } catch {
      /* fail-soft, como la reasignación individual */
    }

    revalidatePath("/mantenimientos");
    revalidatePath("/mantenimientos/rutas");
    revalidatePath("/agenda");
    return { ok: true, asignadas: asignadas.length, omitidas };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
