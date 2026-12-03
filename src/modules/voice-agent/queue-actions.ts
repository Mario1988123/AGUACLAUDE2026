"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { isModuleActiveForCompany } from "@/shared/lib/auth/module-guard";
import { toE164 } from "./guardrails";
import { seedMaintenanceCallQueue, type SeedResult } from "./cola-servidor";

const MANAGER_ROLES = [
  "company_admin",
  "technical_director",
  "telemarketing_director",
];

function canManage(roles: string[], isSuper: boolean): boolean {
  return isSuper || roles.some((r) => MANAGER_ROLES.includes(r));
}

/** Versión con sesión, para el botón "Llenar cola" de la UI. */
export async function seedMaintenanceCallQueueAction(
  daysAhead = 21,
): Promise<SeedResult> {
  try {
    const session = await requireSession();
    if (!session.company_id) {
      return {
        ok: false,
        enqueued: 0,
        skipped: { no_phone: 0, already_queued: 0, excluded: 0 },
        error: "Sin empresa",
      };
    }
    if (!canManage(session.roles, session.is_superadmin)) {
      return {
        ok: false,
        enqueued: 0,
        skipped: { no_phone: 0, already_queued: 0, excluded: 0 },
        error: "No tienes permiso para lanzar llamadas.",
      };
    }
    if (!(await isModuleActiveForCompany(session.company_id, "voice_agent"))) {
      return {
        ok: false,
        enqueued: 0,
        skipped: { no_phone: 0, already_queued: 0, excluded: 0 },
        error: "El módulo Agente de voz IA no está activo.",
      };
    }
    const r = await seedMaintenanceCallQueue(session.company_id, {
      daysAhead,
      createdBy: session.user_id,
    });
    revalidatePath("/agente-voz");
    return r;
  } catch (e) {
    return {
      ok: false,
      enqueued: 0,
      skipped: { no_phone: 0, already_queued: 0, excluded: 0 },
      error: toActionError(e, "seedMaintenanceCallQueueAction"),
    };
  }
}

export interface VoiceTaskRow {
  id: string;
  purpose: "service" | "commercial";
  status: string;
  contact_name: string | null;
  to_phone_e164: string;
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  outcome: string | null;
  outcome_notes: string | null;
  maintenance_job_id: string | null;
  customer_id: string | null;
  lead_id: string | null;
  created_at: string;
}

export async function listVoiceTasks(
  purpose: "service" | "commercial",
  status?: string[],
): Promise<VoiceTaskRow[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  if (!canManage(session.roles, session.is_superadmin)) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  let q = admin
    .from("voice_call_tasks")
    .select(
      "id, purpose, status, contact_name, to_phone_e164, attempts, max_attempts, next_attempt_at, outcome, outcome_notes, maintenance_job_id, customer_id, lead_id, created_at",
    )
    .eq("company_id", session.company_id)
    .eq("purpose", purpose)
    .order("next_attempt_at", { ascending: true })
    .limit(300);
  if (status?.length) q = q.in("status", status);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as VoiceTaskRow[];
}

export async function cancelVoiceTaskAction(
  taskId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!canManage(session.roles, session.is_superadmin)) {
      return { ok: false, error: "Sin permiso" };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { error } = await admin
      .from("voice_call_tasks")
      .update({ status: "cancelled", outcome_notes: "Anulada a mano" })
      .eq("id", taskId)
      .eq("company_id", session.company_id)
      .in("status", ["pending", "calling"]);
    if (error) throw error;
    revalidatePath("/agente-voz");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e, "cancelVoiceTaskAction") };
  }
}

/**
 * Añade un teléfono a la lista de exclusión y cancela lo que tuviera en cola.
 * Las dos cosas, siempre juntas: apuntar el "no me llaméis" y dejar una llamada
 * pendiente en la cola es exactamente el fallo que genera la reclamación.
 */
export async function addDoNotCallAction(
  rawPhone: string,
  reason?: string,
): Promise<{ ok: boolean; error?: string; cancelled?: number }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };

    const phone = toE164(rawPhone);
    if (!phone) return { ok: false, error: "Teléfono no válido" };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { error } = await admin.from("voice_do_not_call").upsert(
      {
        company_id: session.company_id,
        phone_e164: phone,
        reason: reason ?? null,
        source: "manual",
        created_by: session.user_id,
      },
      { onConflict: "company_id,phone_e164" },
    );
    if (error) throw error;

    const { data: cancelled } = await admin
      .from("voice_call_tasks")
      .update({ status: "cancelled", outcome: "opted_out", outcome_notes: reason ?? null })
      .eq("company_id", session.company_id)
      .eq("to_phone_e164", phone)
      .in("status", ["pending", "calling"])
      .select("id");

    revalidatePath("/agente-voz");
    return { ok: true, cancelled: (cancelled as unknown[] | null)?.length ?? 0 };
  } catch (e) {
    return { ok: false, error: toActionError(e, "addDoNotCallAction") };
  }
}
