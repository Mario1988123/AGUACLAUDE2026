import "server-only";

/**
 * Aviso al comercial cuando le asignan leads (investigación 2026-12-03, A3).
 *
 * En la campana, una notificación por lead (enlaza a su ficha). Al móvil, UN
 * solo push por lote: repartir 30 leads no puede sonar 30 veces. Respeta la
 * empresa en servicio y el interruptor de avisos.
 */
import { empresaEstaEnServicio } from "@/shared/lib/empresas/en-servicio";
import { avisoDesactivado } from "@/modules/notifications/avisos-desactivados";
import { nombreDeCliente } from "@/modules/customers/riesgo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const KIND_LEAD_ASIGNADO = "lead_assigned";

export function textoPushAsignacion(cuantos: number, nombreUnico: string | null): { title: string; body: string } {
  if (cuantos === 1) {
    return {
      title: "Te han asignado un lead",
      body: nombreUnico ? `${nombreUnico}. Llámale cuanto antes.` : "Llámale cuanto antes.",
    };
  }
  return { title: `Te han asignado ${cuantos} leads`, body: "Revísalos en Leads y empieza por los más recientes." };
}

export async function avisarLeadsAsignados(
  admin: Admin,
  companyId: string,
  userId: string,
  leadIds: string[],
): Promise<void> {
  if (leadIds.length === 0) return;
  if (!(await empresaEstaEnServicio(admin, companyId))) return;
  if (await avisoDesactivado(admin, companyId, KIND_LEAD_ASIGNADO)) return;

  const nombres = new Map<string, string>();
  for (let i = 0; i < leadIds.length; i += 150) {
    const { data } = await admin
      .from("leads")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .eq("company_id", companyId)
      .in("id", leadIds.slice(i, i + 150));
    for (const l of (data ?? []) as Array<{ id: string; party_kind?: string | null; legal_name?: string | null; trade_name?: string | null; first_name?: string | null; last_name?: string | null }>) nombres.set(l.id, nombreDeCliente(l));
  }

  await admin.from("notifications").insert(
    leadIds.map((id) => ({
      company_id: companyId,
      recipient_user_id: userId,
      kind: KIND_LEAD_ASIGNADO,
      category: "alert",
      severity: "info",
      title: "Te han asignado un lead",
      body: nombres.get(id) ?? null,
      subject_type: "lead",
      subject_id: id,
      action_url: `/leads/${id}`,
    })),
  );

  const unico = leadIds.length === 1 ? leadIds[0]! : null;
  const t = textoPushAsignacion(leadIds.length, unico ? (nombres.get(unico) ?? null) : null);
  try {
    const { sendPushToUser } = await import("@/modules/notifications/push-send");
    await sendPushToUser(userId, {
      title: t.title,
      body: t.body,
      url: unico ? `/leads/${unico}` : "/leads",
      tag: unico ?? KIND_LEAD_ASIGNADO,
    });
  } catch {
    /* un push fallido no rompe la asignación */
  }
}
