import "server-only";

// Sin "use server" (superauditoría 2026-12-03, I4): recibe companyId por
// parámetro y encola llamadas de esa empresa. La llaman el cron de llamadas
// y `seedMaintenanceCallQueueAction` (queue-actions.ts), que comprueba sesión,
// rol y módulo antes.

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toE164, isSpanishMobile } from "./guardrails";
import { loadVoiceSettings } from "./settings";

export interface SeedResult {
  ok: boolean;
  enqueued: number;
  skipped: { no_phone: number; already_queued: number; excluded: number };
  error?: string;
}

/**
 * Llena la cola con los mantenimientos que están esperando una llamada.
 *
 * Qué entra: los `preprogrammed` y `needs_callback` de los próximos N días que
 * todavía no tienen fecha confirmada. Es exactamente la cola que hoy alguien
 * tiene que ir llamando a mano desde /mantenimientos/por-confirmar — no una
 * lista nueva ni un criterio nuevo.
 *
 * Qué NO entra:
 *  · Sin teléfono utilizable → no hay nada que marcar.
 *  · Teléfono en la lista de exclusión → el trigger de la BD lo rechaza, y
 *    aquí lo contamos como excluido en vez de dejar que reviente.
 *  · Ya tiene una llamada viva en cola → el índice único lo impide.
 *
 * Se llama desde el botón de la UI y desde el cron diario. Es idempotente:
 * ejecutarla dos veces seguidas no encola nada la segunda vez.
 */
export async function seedMaintenanceCallQueue(
  companyId: string,
  opts: { daysAhead?: number; limit?: number; createdBy?: string | null } = {},
): Promise<SeedResult> {
  const daysAhead = opts.daysAhead ?? 21;
  const limit = Math.min(opts.limit ?? 200, 500);
  const skipped = { no_phone: 0, already_queued: 0, excluded: 0 };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const settings = await loadVoiceSettings(companyId);
  if (!settings.service_enabled) {
    return {
      ok: false,
      enqueued: 0,
      skipped,
      error: "El agente de voz de servicio está desactivado para esta empresa.",
    };
  }

  const now = new Date();
  const until = new Date(now.getTime() + daysAhead * 86_400_000);

  const { data: jobs, error } = await admin
    .from("maintenance_jobs")
    .select(
      "id, company_id, customer_id, scheduled_at, status, customers(party_kind, first_name, last_name, trade_name, legal_name, phone_primary, deleted_at)",
    )
    .eq("company_id", companyId)
    .in("status", ["preprogrammed", "needs_callback"])
    .is("confirmed_at", null)
    .gte("scheduled_at", now.toISOString())
    .lte("scheduled_at", until.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(limit);
  if (error) throw error;

  type Row = {
    id: string;
    customer_id: string;
    scheduled_at: string | null;
    customers: {
      party_kind: "individual" | "company";
      first_name: string | null;
      last_name: string | null;
      trade_name: string | null;
      legal_name: string | null;
      phone_primary: string | null;
      deleted_at: string | null;
    } | null;
  };

  let enqueued = 0;
  for (const row of (jobs ?? []) as Row[]) {
    const c = row.customers;
    if (!c || c.deleted_at) continue;

    const phone = toE164(c.phone_primary);
    if (!phone) {
      skipped.no_phone++;
      continue;
    }

    const name =
      c.party_kind === "company"
        ? c.trade_name ?? c.legal_name
        : [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || null;

    const { error: insErr } = await admin.from("voice_call_tasks").insert({
      company_id: companyId,
      purpose: "service",
      target_party_kind: c.party_kind,
      customer_id: row.customer_id,
      maintenance_job_id: row.id,
      to_phone_e164: phone,
      contact_name: name,
      max_attempts: settings.max_attempts,
      dedupe_key: `maint:${row.id}`,
      created_by: opts.createdBy ?? null,
      // Los móviles primero: se cogen mucho más que los fijos y la cola rinde
      // más si empieza por ellos.
      next_attempt_at: isSpanishMobile(phone)
        ? now.toISOString()
        : new Date(now.getTime() + 60_000).toISOString(),
    });

    if (insErr) {
      const msg = String((insErr as { message?: string }).message ?? "");
      if (msg.includes("uq_voice_task_alive") || msg.includes("duplicate key")) {
        skipped.already_queued++;
      } else if (msg.includes("VOICE_DNC")) {
        skipped.excluded++;
      } else {
        // Un fallo raro en una fila no debe tumbar el llenado de la cola
        // entera, pero sí tiene que verse en los logs.
        console.error("[voice-agent] no se pudo encolar job", row.id, msg);
        skipped.excluded++;
      }
      continue;
    }
    enqueued++;
  }

  return { ok: true, enqueued, skipped };
}
