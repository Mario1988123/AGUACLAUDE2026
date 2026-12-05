"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession, type SessionClaims } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { registrarAccionSensible } from "@/modules/registro-sensible/registrar";
import { validateIBAN } from "@/shared/lib/validations/spanish";
import {
  borrarIbanLead,
  guardarIbanLead,
  leerIbanLead,
  normalizarIban,
} from "./iban-lead-servidor";

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function esAdmin(s: SessionClaims): boolean {
  return s.is_superadmin || s.roles.includes("company_admin");
}

/** El lead es de la empresa y está en el alcance del usuario (mismo criterio que la ficha). */
async function comprobarLead(session: SessionClaims, leadId: string) {
  if (!session.company_id) throw new Error("Sin empresa");
  const id = z.string().uuid().safeParse(leadId);
  if (!id.success) throw new Error("Lead no válido");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data } = await admin
    .from("leads")
    .select("id, assigned_user_id, created_by, status")
    .eq("id", id.data)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .maybeSingle();
  const lead = data as { id: string; assigned_user_id: string | null; created_by: string | null; status: string } | null;
  if (!lead) throw new Error("Lead no encontrado");
  const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
  const visibles = await resolveVisibleUserIds(session);
  if (visibles !== null) {
    const enAlcance =
      (lead.assigned_user_id && visibles.includes(lead.assigned_user_id)) ||
      (lead.created_by && visibles.includes(lead.created_by));
    if (!enAlcance) throw new Error("Lead no encontrado");
  }
  return { admin, lead, companyId: session.company_id };
}

/** Añade o cambia el IBAN del lead. Cualquiera que pueda ver el lead (como la cuenta del cliente). */
export async function guardarIbanLeadAction(leadId: string, ibanBruto: string): Promise<Resultado> {
  try {
    const session = await requireSession();
    const { admin, lead, companyId } = await comprobarLead(session, leadId);
    if (lead.status === "converted") {
      return { ok: false, error: "El lead ya es cliente: la cuenta se gestiona en la ficha del cliente." };
    }
    {
      const { leadBloqueado } = await import("./bloqueo-servidor");
      const { MENSAJE_LEAD_BLOQUEADO } = await import("./bloqueo");
      if (await leadBloqueado(admin, companyId, lead.id)) return { ok: false, error: MENSAJE_LEAD_BLOQUEADO };
    }
    const iban = normalizarIban(ibanBruto);
    if (!validateIBAN(iban)) return { ok: false, error: "IBAN no válido" };
    const guardado = await guardarIbanLead(admin, { companyId, leadId: lead.id, iban, userId: session.user_id });
    if (!guardado) {
      return { ok: false, error: "Falta aplicar una actualización de la base de datos para guardar el IBAN del lead." };
    }
    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "lead",
      subject_id: lead.id,
      kind: "lead.iban_updated",
      // Nunca el IBAN: solo los 4 últimos.
      payload: { iban_final: iban.slice(-4) },
      actor_user_id: session.user_id,
    });
    revalidatePath(`/leads/${lead.id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** Quita el IBAN del lead. Solo admin (como borrar una cuenta del cliente). */
export async function quitarIbanLeadAction(leadId: string): Promise<Resultado> {
  try {
    const session = await requireSession();
    if (!esAdmin(session)) return { ok: false, error: "Solo el admin de empresa puede quitar datos bancarios" };
    const { admin, lead, companyId } = await comprobarLead(session, leadId);
    await borrarIbanLead(admin, companyId, lead.id);
    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "lead",
      subject_id: lead.id,
      kind: "lead.iban_removed",
      payload: {},
      actor_user_id: session.user_id,
    });
    revalidatePath(`/leads/${lead.id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** IBAN completo del lead. Solo admin; queda en el registro de acciones sensibles. */
export async function revelarIbanLeadAction(leadId: string): Promise<Resultado<{ iban: string }>> {
  try {
    const session = await requireSession();
    if (!esAdmin(session)) return { ok: false, error: "Solo el admin de empresa puede ver el IBAN completo" };
    const { admin, lead, companyId } = await comprobarLead(session, leadId);
    const iban = await leerIbanLead(admin, companyId, lead.id);
    if (!iban) return { ok: false, error: "El lead no tiene IBAN" };
    await registrarAccionSensible({
      companyId,
      userId: session.user_id,
      accion: "iban_revelado",
      detalle: { lead: lead.id, iban_final: iban.slice(-4) },
    });
    return { ok: true, iban };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
