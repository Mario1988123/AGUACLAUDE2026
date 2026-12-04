"use server";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { evaluarRiesgo, senalesVacias, type EvaluacionRiesgo } from "./riesgo";

/**
 * Recalcula el riesgo (0-100) de UN cliente y lo guarda en
 * customers.churn_score / churn_score_at. Mayor = más riesgo.
 *
 * Desde 2026-12-04 (investigación D3) usa las MISMAS señales que el cron
 * `churn` y la lista de clientes en riesgo (ver riesgo.ts): retirada pedida,
 * cobro en mano vencido, quejas e incidencias abiertas, mantenimiento vencido
 * sin hacer y fin de permanencia cerca. La fórmula antigua (inactividad,
 * cobro rechazado, contrato cancelado) se ha retirado.
 */
export async function recomputeChurnScoreAction(
  customerId: string,
): Promise<{ ok: true; score: number; motivos: string[] } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // SEGURIDAD: admin salta RLS → el cliente tiene que ser de la empresa.
    const { data: cli } = await admin
      .from("customers")
      .select("id")
      .eq("id", customerId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (!cli) return { ok: false, error: "Cliente no encontrado" };

    const { cargarSenalesRiesgo } = await import("./riesgo-servidor");
    const senales = await cargarSenalesRiesgo(admin, [session.company_id]);
    const ev: EvaluacionRiesgo = evaluarRiesgo(senales.get(customerId)?.senales ?? senalesVacias());

    await admin
      .from("customers")
      .update({ churn_score: ev.puntos, churn_score_at: new Date().toISOString() })
      .eq("id", customerId)
      .eq("company_id", session.company_id);
    return { ok: true, score: ev.puntos, motivos: ev.motivos };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error desconocido",
    };
  }
}
