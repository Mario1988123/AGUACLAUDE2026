"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { ESTADOS_CERRABLES, ESTADOS_REAGENDABLES, puedeLimpiarPruebas, textoMotivoCierre } from "./atascadas-logica";
import { cancelarInstalacionDePrueba, marcarLeadPerdidoPorPrueba } from "./instalacion-prueba";

const cerrarSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, "Elige al menos una prueba").max(200),
  motivo: z.string().trim().min(3, "Escribe el motivo").max(300),
  /**
   * true = «Archivar»: se cierra sin tocar el lead (sigue vivo para el
   * comercial). Solo para pruebas sin equipo instalado.
   * false = «No se la queda»: venta perdida, el lead pasa a perdido.
   */
  archivar: z.boolean(),
});

/**
 * Cierra en lote pruebas atascadas (A2). Queda como «rechazada» con el motivo
 * (el CHECK de decided_outcome solo admite accepted/rejected). Cancela su
 * instalación y su cita abiertas. Compare-and-set por estado: una prueba que
 * otro movió entretanto no se toca.
 */
export async function cerrarPruebasAtascadasAction(
  input: unknown,
): Promise<{ ok: true; cerradas: number; con_equipo: number; omitidas: number } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!puedeLimpiarPruebas(session)) return { ok: false, error: "Esta limpieza la hace la oficina" };
    const companyId = session.company_id;
    const parsed = parseOrFriendly(cerrarSchema, input, "Cerrar pruebas");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    // Archivar solo sin equipo en casa del cliente: si está instalada hay
    // que decidir (y retirar), no archivar.
    const estados = parsed.archivar ? ["draft", "scheduled"] : [...ESTADOS_CERRABLES];
    const motivo = textoMotivoCierre(parsed.motivo, parsed.archivar);
    const ahora = new Date().toISOString();
    const { data, error } = await admin
      .from("free_trials")
      .update({ status: "rejected", decided_at: ahora, decided_outcome: "rejected", rejected_reason: motivo })
      .in("id", parsed.ids)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .is("decided_outcome", null)
      .in("status", estados)
      .select("id, installed_at");
    if (error) return { ok: false, error: error.message };
    const cerradas = (data ?? []) as Array<{ id: string; installed_at: string | null }>;

    for (const p of cerradas) {
      await cancelarInstalacionDePrueba(admin, companyId, p.id, `Prueba cerrada: ${motivo}`);
      if (!parsed.archivar) {
        await marcarLeadPerdidoPorPrueba(admin, companyId, p.id, parsed.motivo, session.user_id);
      }
    }
    if (cerradas.length > 0) {
      await admin.from("events").insert(
        cerradas.map((p) => ({
          company_id: companyId,
          subject_type: "free_trial",
          subject_id: p.id,
          kind: parsed.archivar ? "free_trial.archived" : "free_trial.rejected",
          payload: { reason: motivo, en_lote: true },
          actor_user_id: session.user_id,
        })),
      );
    }

    revalidatePath("/pruebas-gratuitas");
    revalidatePath("/pruebas-gratuitas/atascadas");
    revalidatePath("/instalaciones");
    return {
      ok: true,
      cerradas: cerradas.length,
      con_equipo: cerradas.filter((p) => !!p.installed_at).length,
      omitidas: parsed.ids.length - cerradas.length,
    };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

const devolverSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, "Elige al menos una prueba").max(200),
});

/**
 * «Volver a por agendar» (A2): la agendada que no se instaló pierde su fecha
 * y vuelve a pedida (borrador). Se cancelan su instalación y su cita para que
 * no sigan en /instalaciones ni en la agenda del instalador.
 */
export async function devolverPruebasAPorAgendarAction(
  input: unknown,
): Promise<{ ok: true; devueltas: number } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!puedeLimpiarPruebas(session)) return { ok: false, error: "Esta limpieza la hace la oficina" };
    const companyId = session.company_id;
    const parsed = parseOrFriendly(devolverSchema, input, "Volver a por agendar");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data, error } = await admin
      .from("free_trials")
      .update({ status: "draft", scheduled_at: null })
      .in("id", parsed.ids)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .is("installed_at", null)
      .in("status", [...ESTADOS_REAGENDABLES])
      .select("id");
    if (error) return { ok: false, error: error.message };
    const devueltas = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
    for (const id of devueltas) {
      await cancelarInstalacionDePrueba(admin, companyId, id, "Sin instalar en su fecha: vuelve a por agendar");
    }
    if (devueltas.length > 0) {
      await admin.from("events").insert(
        devueltas.map((id) => ({
          company_id: companyId,
          subject_type: "free_trial",
          subject_id: id,
          kind: "free_trial.unscheduled",
          payload: { en_lote: true },
          actor_user_id: session.user_id,
        })),
      );
    }
    revalidatePath("/pruebas-gratuitas");
    revalidatePath("/pruebas-gratuitas/atascadas");
    revalidatePath("/instalaciones");
    revalidatePath("/agenda");
    return { ok: true, devueltas: devueltas.length };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
