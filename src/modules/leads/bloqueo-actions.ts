"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { CAMBIOS_DESBLOQUEAR, puedeGestionarLeadBloqueado } from "./bloqueo";

/**
 * Lead bloqueado tras rechazar la oficina su alta a distancia (Mario
 * 2026-12-05): solo admin y director comercial lo DESBLOQUEAN (vuelve a estar
 * disponible para el comercial) o lo BORRAN (borrado lógico, como siempre).
 * Escrituras con el cliente admin tras comprobar el rol y con company_id.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const schema = z.object({ lead_id: z.string().uuid() });

async function leadBloqueadoDeEmpresa(admin: Admin, companyId: string, leadId: string) {
  const { data, error } = await admin
    .from("leads")
    .select("id, bloqueado_at")
    .eq("id", leadId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as { id: string; bloqueado_at: string | null } | null;
}

export async function desbloquearLeadAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeGestionarLeadBloqueado(session)) {
      return { ok: false, error: "Solo administración o dirección comercial pueden desbloquear un lead." };
    }
    const { lead_id } = parseOrFriendly(schema, input, "Desbloquear lead");
    const admin = createAdminClient() as Admin;
    const lead = await leadBloqueadoDeEmpresa(admin, session.company_id, lead_id);
    if (!lead) return { ok: false, error: "Lead no encontrado" };
    if (!lead.bloqueado_at) return { ok: false, error: "Este lead no está bloqueado." };
    const { data, error } = await admin
      .from("leads")
      .update(CAMBIOS_DESBLOQUEAR)
      .eq("id", lead_id)
      .eq("company_id", session.company_id)
      .not("bloqueado_at", "is", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!(data ?? []).length) return { ok: false, error: "Otra persona acaba de cambiar este lead. Recarga la página." };
    try {
      await admin.from("events").insert({
        company_id: session.company_id,
        subject_type: "lead",
        subject_id: lead_id,
        kind: "lead.desbloqueado",
        payload: {},
        actor_user_id: session.user_id,
      });
    } catch {
      /* informativo */
    }
    revalidatePath("/leads");
    revalidatePath(`/leads/${lead_id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function borrarLeadBloqueadoAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeGestionarLeadBloqueado(session)) {
      return { ok: false, error: "Solo administración o dirección comercial pueden borrar un lead bloqueado." };
    }
    const { lead_id } = parseOrFriendly(schema, input, "Borrar lead");
    const admin = createAdminClient() as Admin;
    const lead = await leadBloqueadoDeEmpresa(admin, session.company_id, lead_id);
    if (!lead) return { ok: false, error: "Lead no encontrado" };
    if (!lead.bloqueado_at) return { ok: false, error: "Este lead no está bloqueado." };
    const { data, error } = await admin
      .from("leads")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", lead_id)
      .eq("company_id", session.company_id)
      .not("bloqueado_at", "is", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!(data ?? []).length) return { ok: false, error: "Otra persona acaba de cambiar este lead. Recarga la página." };
    try {
      await admin.from("events").insert({
        company_id: session.company_id,
        subject_type: "lead",
        subject_id: lead_id,
        kind: "lead.deleted",
        payload: { bloqueado: true },
        actor_user_id: session.user_id,
      });
    } catch {
      /* informativo */
    }
    revalidatePath("/leads");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
