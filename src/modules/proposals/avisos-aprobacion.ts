import "server-only";

import { notify, notifyByRoles } from "@/modules/notifications/notifier";

/**
 * Avisos del circuito «Esperando aprobación» (Superauditoría 2026-12-03, B2).
 *
 * - Al quedar una propuesta en pending_approval (precio bajo el mínimo
 *   autorizado), aviso a admin y director comercial, como dice
 *   Configuración → Propuestas («notifica a admin/director comercial»).
 * - Al aprobarla o rechazarla, aviso al comercial que la creó.
 *
 * Idempotente: `notifyByRoles` no repite el mismo kind y propuesta en 2 h, y
 * quien llama solo avisa cuando el UPDATE condicional ha cambiado la fila
 * (aprobar o rechazar dos veces no manda dos avisos). Nunca tumba el flujo:
 * un fallo del aviso se registra y sigue.
 */

export const ROLES_APRUEBAN_PROPUESTAS = ["company_admin", "commercial_director"] as const;

export const KIND_PENDIENTE = "proposal.pending_approval";
export const KIND_APROBADA = "proposal.approved";
export const KIND_RECHAZADA = "proposal.approval_rejected";

export function nombrePropuesta(referencia: string | null | undefined, id: string): string {
  return referencia?.trim() ? referencia.trim() : `#${id.slice(0, 8)}`;
}

export function textoAvisoPendiente(referencia: string | null | undefined, id: string) {
  return {
    title: `Propuesta ${nombrePropuesta(referencia, id)} esperando aprobación`,
    body: "Tiene un precio por debajo del mínimo autorizado. El comercial está esperando para seguir con la venta.",
  };
}

export function textoAvisoResuelta(
  resultado: "aprobada" | "rechazada",
  referencia: string | null | undefined,
  id: string,
  motivo?: string | null,
) {
  const nombre = nombrePropuesta(referencia, id);
  if (resultado === "aprobada") {
    return {
      title: `Propuesta ${nombre} aprobada`,
      body: "La oficina ha aprobado el precio. Ya puedes seguir con la venta.",
    };
  }
  return {
    title: `Propuesta ${nombre} no aprobada`,
    body: motivo?.trim()
      ? `La oficina no ha aprobado el precio: ${motivo.trim()}. Revisa el precio y vuelve a guardarla.`
      : "La oficina no ha aprobado el precio. Revisa el precio y vuelve a guardarla.",
  };
}

export async function avisarPropuestaPendiente(
  companyId: string,
  proposalId: string,
  referencia: string | null,
): Promise<void> {
  try {
    await notifyByRoles(companyId, [...ROLES_APRUEBAN_PROPUESTAS], {
      kind: KIND_PENDIENTE,
      category: "alert",
      severity: "warning",
      ...textoAvisoPendiente(referencia, proposalId),
      subject_type: "proposal",
      subject_id: proposalId,
      action_url: `/propuestas/${proposalId}`,
    });
  } catch (e) {
    console.error("[propuestas] aviso de aprobación pendiente:", e);
  }
}

export async function avisarPropuestaResuelta(o: {
  companyId: string;
  proposalId: string;
  referencia: string | null;
  creadaPor: string | null;
  actorId: string;
  resultado: "aprobada" | "rechazada";
  motivo?: string | null;
}): Promise<void> {
  // Si la aprueba quien la creó (admin que vende), no hace falta avisarle.
  if (!o.creadaPor || o.creadaPor === o.actorId) return;
  try {
    await notify({
      company_id: o.companyId,
      recipient_user_id: o.creadaPor,
      kind: o.resultado === "aprobada" ? KIND_APROBADA : KIND_RECHAZADA,
      category: "alert",
      severity: o.resultado === "aprobada" ? "success" : "warning",
      ...textoAvisoResuelta(o.resultado, o.referencia, o.proposalId, o.motivo),
      subject_type: "proposal",
      subject_id: o.proposalId,
      action_url: `/propuestas/${o.proposalId}`,
    });
  } catch (e) {
    console.error("[propuestas] aviso de aprobación resuelta:", e);
  }
}
