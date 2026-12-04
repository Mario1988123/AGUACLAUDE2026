"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { claveDiaMadrid, sumarDiasClave } from "@/modules/scheduling/fechas-madrid";
import { formatDateTimeES } from "@/shared/lib/format-date";
import { nombreDeCliente } from "./riesgo";

/**
 * «Crear tarea/llamada» desde la lista de clientes en riesgo: una llamada en
 * la agenda, mañana a las 10:00 [decide], para el comercial dueño del cliente
 * (o para quien la crea si no tiene). Usa la acción normal de la agenda, que
 * comprueba permisos y empresa. Si ya hay una llamada pendiente para ese
 * cliente, no se duplica.
 */
export async function crearLlamadaRiesgoAction(input: {
  customerId: string;
  motivos: string[];
}): Promise<{ ok: true; cuando: string } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: cli } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name, assigned_user_id")
      .eq("id", input.customerId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (!cli) return { ok: false, error: "Cliente no encontrado" };

    const { data: pendiente } = await admin
      .from("agenda_events")
      .select("starts_at")
      .eq("company_id", session.company_id)
      .eq("subject_type", "customer")
      .eq("subject_id", input.customerId)
      .eq("kind", "call")
      .eq("status", "scheduled")
      .is("deleted_at", null)
      .gte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (pendiente?.starts_at) {
      return { ok: false, error: `Ya hay una llamada pendiente para el ${formatDateTimeES(pendiente.starts_at)}.` };
    }

    const manana = sumarDiasClave(claveDiaMadrid(new Date()), 1);
    const motivos = (input.motivos ?? []).map((m) => String(m).slice(0, 120)).slice(0, 8);
    const { createAgendaEventAction } = await import("@/modules/agenda/actions");
    await createAgendaEventAction({
      kind: "call",
      title: `Llamar a ${nombreDeCliente(cli)} (cliente en riesgo)`,
      description: motivos.length > 0 ? `Motivos: ${motivos.join(" · ")}.` : "",
      starts_at: `${manana}T10:00`,
      ends_at: `${manana}T10:15`,
      assigned_user_id: cli.assigned_user_id ?? session.user_id,
      subject_type: "customer",
      subject_id: input.customerId,
    });
    revalidatePath("/clientes/riesgo");
    revalidatePath("/agenda");
    return { ok: true, cuando: `${manana.split("-").reverse().join("/")} a las 10:00` };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
