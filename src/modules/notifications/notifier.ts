import "server-only";

// Sin "use server" (superauditoría 2026-12-03, I4): crean avisos y push para
// cualquier usuario o empresa que se les pase. Solo las llaman otras acciones
// del servidor y los crons, que ya han comprobado la sesión o el CRON_SECRET.

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { categoryOfKind } from "./category-of-kind";
import { empresaEstaEnServicio } from "@/shared/lib/empresas/en-servicio";
import { avisoDesactivado } from "./avisos-desactivados";

export type NotificationSeverity = "info" | "success" | "warning" | "error";
/**
 * Categoría de la notificación:
 * - 'alert' → accionable / urgente (incidencia, asignación, stock bajo,
 *   antifraude, validación pendiente, solicitudes). Llega al bell del header.
 * - 'event' → evento informativo (nuevo lead, contrato firmado, cliente creado,
 *   instalación completada). Solo aparece en /notificaciones pestaña Eventos.
 *
 * Regla mental: si el usuario tiene que HACER algo o ENTERARSE para reaccionar
 * → alert. Si es solo "se ha producido X" sin requerir acción → event.
 */
export type NotificationCategory = "alert" | "event";
export type NotificationSubjectType =
  | "lead"
  | "customer"
  | "proposal"
  | "contract"
  | "installation"
  | "maintenance"
  | "incident"
  | "wallet_entry"
  | "product"
  | "invoice"
  | "free_trial"
  | "agenda"
  | "loading_request"
  | "user";

export interface NotifyInput {
  company_id: string;
  recipient_user_id: string;
  kind: string;
  category?: NotificationCategory;
  severity?: NotificationSeverity;
  title: string;
  body?: string | null;
  subject_type?: NotificationSubjectType | null;
  subject_id?: string | null;
  action_url?: string | null;
  expires_at?: string | null;
}

export async function notify(input: NotifyInput): Promise<void> {
  const admin = createAdminClient();
  // Empresa pausada o de baja: ni aviso ni push (Mario 2026-11-28).
  if (!(await empresaEstaEnServicio(admin, input.company_id))) return;
  // Aviso apagado por la empresa en Configuración → Notificaciones
  // (Mario 2026-11-26): ni notificación ni push.
  if (await avisoDesactivado(admin, input.company_id, input.kind)) return;
  const finalCategory = input.category ?? categoryOfKind(input.kind);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (admin as any).from("notifications").insert({
    company_id: input.company_id,
    recipient_user_id: input.recipient_user_id,
    kind: input.kind,
    category: finalCategory,
    severity: input.severity ?? "info",
    title: input.title,
    body: input.body ?? null,
    subject_type: input.subject_type ?? null,
    subject_id: input.subject_id ?? null,
    action_url: input.action_url ?? null,
    expires_at: input.expires_at ?? null,
  });
  // Push al móvil SOLO para alertas accionables. Los eventos informativos
  // (lead.created, contract.signed…) se quedan en la campana y en
  // /notificaciones. No spamea el móvil cuando el usuario está fuera.
  // Fail-soft: si VAPID no está configurado, no-op silente.
  if (finalCategory === "alert") {
    try {
      const { sendPushToUser } = await import("./push-send");
      await sendPushToUser(input.recipient_user_id, {
        title: input.title,
        body: input.body ?? undefined,
        url: input.action_url ?? undefined,
        tag: input.subject_id ?? input.kind,
      });
    } catch {
      /* push fail no debe romper la notif in-app */
    }
  }
}

/**
 * Envía la misma notificación a todos los usuarios con cualquiera de los role_keys
 * activos en la empresa indicada. Sin destinatarios, no falla — solo no envía.
 */
export async function notifyByRoles(
  companyId: string,
  roleKeys: string[],
  payload: Omit<NotifyInput, "company_id" | "recipient_user_id">,
): Promise<void> {
  if (roleKeys.length === 0) return;
  const admin = createAdminClient();
  // Empresa pausada o de baja: ni aviso ni push (Mario 2026-11-28).
  if (!(await empresaEstaEnServicio(admin, companyId))) return;
  // Aviso apagado por la empresa (Mario 2026-11-26): ni notificación ni push.
  if (await avisoDesactivado(admin, companyId, payload.kind)) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: roles } = await (admin as any)
    .from("user_roles")
    .select("user_id")
    .eq("company_id", companyId)
    .in("role_key", roleKeys)
    .is("revoked_at", null);

  const recipients = Array.from(
    new Set(((roles ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)),
  );
  if (recipients.length === 0) return;

  // Dedupe (decisión 2026-05-20): si existe ya una notificación con
  // mismo (company_id, recipient, kind, subject_id) creada en las
  // últimas 2 horas, no insertamos duplicado. Evita spam por crons
  // que reprocesan el mismo evento.
  let recipientsToNotify = recipients;
  if (payload.subject_id) {
    try {
      const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: existing } = await (admin as any)
        .from("notifications")
        .select("recipient_user_id")
        .eq("company_id", companyId)
        .eq("kind", payload.kind)
        .eq("subject_id", payload.subject_id)
        .in("recipient_user_id", recipients)
        .gte("created_at", twoHoursAgo);
      const alreadyNotified = new Set(
        ((existing ?? []) as Array<{ recipient_user_id: string }>).map(
          (r) => r.recipient_user_id,
        ),
      );
      recipientsToNotify = recipients.filter((uid) => !alreadyNotified.has(uid));
      if (recipientsToNotify.length === 0) return;
    } catch {
      /* fail-soft: si SELECT falla, insertamos todos */
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (admin as any).from("notifications").insert(
    recipientsToNotify.map((uid) => ({
      company_id: companyId,
      recipient_user_id: uid,
      kind: payload.kind,
      category: payload.category ?? categoryOfKind(payload.kind),
      severity: payload.severity ?? "info",
      title: payload.title,
      body: payload.body ?? null,
      subject_type: payload.subject_type ?? null,
      subject_id: payload.subject_id ?? null,
      action_url: payload.action_url ?? null,
      expires_at: payload.expires_at ?? null,
    })),
  );

  // Push al móvil para los destinatarios — solo si es alerta accionable.
  // Fail-soft: VAPID puede no estar configurado y no debe romper.
  const cat = payload.category ?? categoryOfKind(payload.kind);
  if (cat === "alert") {
    try {
      const { sendPushToUser } = await import("./push-send");
      await Promise.all(
        recipientsToNotify.map((uid) =>
          sendPushToUser(uid, {
            title: payload.title,
            body: payload.body ?? undefined,
            url: payload.action_url ?? undefined,
            tag: payload.subject_id ?? payload.kind,
          }).catch(() => undefined),
        ),
      );
    } catch {
      /* push fail no rompe nada */
    }
  }
}

/**
 * Wrappers de conveniencia para los eventos más comunes — fail-soft (try/catch
 * dentro porque las notificaciones nunca deben tumbar el flujo principal).
 */
export async function notifyLeadCreated(
  companyId: string,
  leadId: string,
  leadName: string,
): Promise<void> {
  try {
    await notifyByRoles(companyId, ["company_admin", "telemarketing_director", "commercial_director"], {
      kind: "lead.created",
      category: "event", // hito informativo, no acción urgente
      severity: "info",
      title: "Nuevo lead",
      body: leadName,
      subject_type: "lead",
      subject_id: leadId,
      action_url: `/leads/${leadId}`,
    });
  } catch {
    /* no-op */
  }
}

export async function notifyContractSigned(
  companyId: string,
  contractId: string,
  ref: string | null,
): Promise<void> {
  try {
    await notifyByRoles(
      companyId,
      ["company_admin", "commercial_director", "technical_director"],
      {
        kind: "contract.signed",
        category: "event", // hito ya cerrado, informativo
        severity: "success",
        title: "Contrato firmado",
        body: ref ? `Ref ${ref}` : null,
        subject_type: "contract",
        subject_id: contractId,
        action_url: `/contratos/${contractId}`,
      },
    );
  } catch {
    /* no-op */
  }
}

export async function notifyInstallationCompleted(
  companyId: string,
  installationId: string,
  ref: string | null,
  /** ID del comercial que firmó el contrato (sales_rep). Recibe una
   *  notificación específica indicando que el cliente está instalado
   *  → cobra comisión + suma puntos. */
  salesRepUserId?: string | null,
): Promise<void> {
  // Notificación a admin/directores (gestión)
  try {
    await notifyByRoles(
      companyId,
      ["company_admin", "technical_director", "commercial_director"],
      {
        kind: "installation.completed",
        category: "event", // ya hecho, informativo
        severity: "success",
        title: "Instalación completada",
        body: ref ? `Ref ${ref}` : null,
        subject_type: "installation",
        subject_id: installationId,
        action_url: `/instalaciones/${installationId}`,
      },
    );
  } catch {
    /* no-op */
  }

  // Notificación específica al comercial — el comercial NO ve la
  // página de instalaciones, pero sí debe enterarse de que su venta
  // se ha hecho efectiva para cobrar comisión.
  if (salesRepUserId) {
    try {
      await notify({
        company_id: companyId,
        recipient_user_id: salesRepUserId,
        kind: "installation.completed",
        category: "event", // hito ya cerrado para el comercial
        severity: "success",
        title: "✓ Tu cliente ya está instalado",
        body: ref
          ? `Ref ${ref} — venta efectiva, comisión y puntos sumados`
          : "Venta efectiva, comisión y puntos sumados",
        subject_type: "installation",
        subject_id: installationId,
        action_url: `/contratos`,
      });
    } catch {
      /* no-op */
    }
  }
}

export async function notifyPaymentPendingValidation(
  companyId: string,
  entryId: string,
  amountCents: number,
  concept: string,
  method: string,
): Promise<void> {
  try {
    const eur = (amountCents / 100).toLocaleString("es-ES", {
      style: "currency",
      currency: "EUR",
    });
    await notifyByRoles(companyId, ["company_admin", "commercial_director"], {
      kind: "wallet.pending_validation",
      category: "alert", // requiere validación humana
      severity: "warning",
      title: "Pago pendiente de validar",
      body: `${eur} · ${concept} (${method})`,
      subject_type: "wallet_entry",
      subject_id: entryId,
      action_url: `/wallet`,
    });
  } catch {
    /* no-op */
  }
}

export async function notifyIncidentCreated(
  companyId: string,
  incidentId: string,
  title: string,
  severity: "low" | "medium" | "high" | "critical",
): Promise<void> {
  try {
    const sev: NotificationSeverity =
      severity === "critical" || severity === "high" ? "error" : "warning";
    await notifyByRoles(
      companyId,
      ["company_admin", "technical_director"],
      {
        kind: "incident.created",
        category: "alert", // hay que atender la incidencia
        severity: sev,
        title: "Nueva incidencia",
        body: title,
        subject_type: "incident",
        subject_id: incidentId,
        action_url: `/incidencias`,
      },
    );
  } catch {
    /* no-op */
  }
}
