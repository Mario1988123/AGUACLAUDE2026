"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import { ESTADOS_LEAD_ABIERTO } from "./inactividad-logica";
import { puedeQuedarseLeads, puedeRepartirBolsa, repartirPorTurnos, resumenReparto } from "./bolsa-logica";
import { autoservicioBolsaActivo, comercialesDestino } from "./bolsa-servidor";

const repartirSchema = z.object({
  lead_ids: z.array(z.string().uuid()).min(1, "Elige al menos un lead").max(500),
  /** Un comercial = asignar todo a él; varios = por turnos. */
  user_ids: z.array(z.string().uuid()).min(1, "Elige a quién se reparten").max(50),
});

/**
 * Reparte leads de la BOLSA (sin asignar) en bloque: a un comercial o por
 * turnos entre varios (A4). Admin y director comercial; el director solo a
 * comerciales de su equipo. Compare-and-set: solo se asignan los que siguen
 * sin dueño (si otro los cogió entretanto, no se pisan).
 */
export async function repartirBolsaAction(
  input: unknown,
): Promise<{ ok: true; asignados: number; resumen: string } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!puedeRepartirBolsa(session)) {
      return { ok: false, error: "Solo el admin o el director comercial reparten la bolsa" };
    }
    const companyId = session.company_id;
    const parsed = parseOrFriendly(repartirSchema, input, "Repartir leads");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    const visibles = await resolveVisibleUserIds(session);
    const destinos = await comercialesDestino(admin, companyId, visibles);
    const validos = new Set(destinos.map((d) => d.user_id));
    const invalido = parsed.user_ids.find((u) => !validos.has(u));
    if (invalido) {
      return {
        ok: false,
        error: visibles
          ? "Solo puedes repartir a comerciales activos de tu equipo"
          : "Solo se reparte a comerciales activos de tu empresa",
      };
    }

    const reparto = repartirPorTurnos(parsed.lead_ids, parsed.user_ids);
    const ahora = new Date().toISOString();
    const asignadosPor = new Map<string, string[]>();
    for (const [userId, ids] of reparto) {
      if (ids.length === 0) continue;
      const { data, error } = await admin
        .from("leads")
        .update({ assigned_user_id: userId, assigned_at: ahora, assigned_by: session.user_id })
        .in("id", ids)
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .is("assigned_user_id", null)
        .in("status", ESTADOS_LEAD_ABIERTO as unknown as string[])
        .select("id");
      if (error) return { ok: false, error: error.message };
      asignadosPor.set(userId, ((data ?? []) as Array<{ id: string }>).map((r) => r.id));
    }

    const eventos = Array.from(asignadosPor.entries()).flatMap(([userId, ids]) =>
      ids.map((id) => ({
        company_id: companyId,
        subject_type: "lead",
        subject_id: id,
        kind: "lead.reassigned",
        payload: { to_user_id: userId, from_user_id: null, desde_bolsa: true, por_turnos: parsed.user_ids.length > 1 },
        actor_user_id: session.user_id,
      })),
    );
    if (eventos.length > 0) await admin.from("events").insert(eventos);

    // Aviso al comercial: uno por lead en la campana, un push por lote.
    const { avisarLeadsAsignados } = await import("./aviso-asignacion");
    for (const [userId, ids] of asignadosPor) {
      if (ids.length === 0 || userId === session.user_id) continue;
      try {
        await avisarLeadsAsignados(admin, companyId, userId, ids);
      } catch (e) {
        console.error("[repartirBolsa] aviso:", e);
      }
    }

    const total = Array.from(asignadosPor.values()).reduce((n, ids) => n + ids.length, 0);
    const nombres = new Map(destinos.map((d) => [d.user_id, d.nombre]));
    revalidatePath("/leads");
    revalidatePath("/leads/bolsa");
    revalidatePath("/dashboard");
    return { ok: true, asignados: total, resumen: resumenReparto(asignadosPor, nombres) };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * «Me lo quedo»: el comercial se asigna un lead de la bolsa, si la empresa lo
 * permite (Configuración → Leads). Compare-and-set: si otro lo cogió antes,
 * avisa y no lo pisa.
 */
export async function quedarmeLeadAction(
  leadId: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    const id = z.string().uuid().safeParse(leadId);
    if (!id.success) return { ok: false, error: "Lead no válido" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const activo = await autoservicioBolsaActivo(admin, session.company_id);
    if (!puedeQuedarseLeads(session, activo)) {
      return { ok: false, error: "Tu empresa no permite quedarse leads de la bolsa" };
    }
    const { data, error } = await admin
      .from("leads")
      .update({ assigned_user_id: session.user_id, assigned_at: new Date().toISOString(), assigned_by: session.user_id })
      .eq("id", id.data)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .is("assigned_user_id", null)
      .in("status", ESTADOS_LEAD_ABIERTO as unknown as string[])
      .select("id");
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: "Ese lead ya lo ha cogido otra persona" };
    await admin.from("events").insert({
      company_id: session.company_id,
      subject_type: "lead",
      subject_id: id.data,
      kind: "lead.reassigned",
      payload: { to_user_id: session.user_id, from_user_id: null, desde_bolsa: true, me_lo_quedo: true },
      actor_user_id: session.user_id,
    });
    revalidatePath("/leads");
    revalidatePath("/leads/bolsa");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
