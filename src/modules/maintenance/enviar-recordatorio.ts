import "server-only";

// Correo al cliente para que confirme su visita de mantenimiento (plantilla
// `maintenance_confirm_request`) o la reconfirme la víspera
// (`maintenance_day_before`). Lo usan el cron de recordatorios y el envío
// manual en lote del planificador de rutas. Sin "use server": nunca lo llama
// el navegador directamente.

import { sendViaSmtp } from "@/modules/mailing/smtp";
import { renderTemplate, buildEmailHtml } from "@/modules/mailing/templates";
import { getSystemTemplateByKey } from "@/modules/mailing/system-templates";
import { ensureConfirmationToken } from "@/modules/maintenance/token-confirmacion";

export type MotivoNoEnviado = "sin_email" | "sin_consentimiento" | "sin_token" | "sin_plantilla" | "fallo_envio";

export type ResultadoRecordatorio = { ok: true } | { ok: false; motivo: MotivoNoEnviado; error?: string };

export async function sendMaintenanceReminder(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  job: {
    id: string;
    company_id: string;
    customer_id: string;
    scheduled_at: string;
    technician_user_id: string | null;
    /** Dirección de la visita (o de su equipo); sin ella, la principal. */
    direccion_id?: string | null;
  },
  templateKey: "maintenance_confirm_request" | "maintenance_day_before",
): Promise<ResultadoRecordatorio> {
  // Cliente + email
  const { data: customer } = await admin
    .from("customers")
    .select("email, first_name, last_name, trade_name, legal_name, party_kind")
    .eq("id", job.customer_id)
    .maybeSingle();
  const c = customer as {
    email: string | null;
    first_name: string | null;
    last_name: string | null;
    trade_name: string | null;
    legal_name: string | null;
    party_kind: string | null;
  } | null;
  if (!c?.email) return { ok: false, motivo: "sin_email" };

  // RGPD — data_processing
  const { data: dp } = await admin
    .from("customer_consents")
    .select("granted")
    .eq("customer_id", job.customer_id)
    .eq("kind", "data_processing")
    .order("granted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (dp && (dp as { granted: boolean }).granted === false) return { ok: false, motivo: "sin_consentimiento" };

  // Empresa
  const { data: company } = await admin
    .from("companies")
    .select("name, logo_url, primary_color")
    .eq("id", job.company_id)
    .maybeSingle();
  const { data: cs } = await admin
    .from("company_settings")
    .select(
      "fiscal_legal_name, fiscal_tax_id, fiscal_street, fiscal_email, fiscal_phone, fiscal_logo_url, pdf_brand_color",
    )
    .eq("company_id", job.company_id)
    .maybeSingle();

  // Dirección de la visita; si no tiene, la principal del cliente.
  const qDir = admin
    .from("addresses")
    .select("street_type, street, street_number, postal_code, city")
    .eq("customer_id", job.customer_id);
  const { data: addr } = await (job.direccion_id
    ? qDir.eq("id", job.direccion_id)
    : qDir.eq("is_primary", true)
  ).maybeSingle();
  const a = addr as
    | {
        street_type: string | null;
        street: string | null;
        street_number: string | null;
        postal_code: string | null;
        city: string | null;
      }
    | null;
  const customerAddress = a?.street
    ? `${a.street_type ? a.street_type + " " : ""}${a.street}${a.street_number ? " " + a.street_number : ""}${a.postal_code ? ", " + a.postal_code : ""}${a.city ? " " + a.city : ""}`
    : "";

  // Técnico
  let technicianName = "Nuestro técnico";
  if (job.technician_user_id) {
    const { data: prof } = await admin
      .from("user_profiles")
      .select("full_name")
      .eq("user_id", job.technician_user_id)
      .maybeSingle();
    const fn = (prof as { full_name: string | null } | null)?.full_name;
    if (fn) technicianName = fn;
  }

  // Token público
  const token = await ensureConfirmationToken(job.id);
  if (!token) return { ok: false, motivo: "sin_token" };
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ??
    "https://crm.example.com";
  const confirmUrl = `${baseUrl}/m/${token}`;

  const firstName =
    c.party_kind === "company"
      ? c.trade_name ?? c.legal_name ?? "Cliente"
      : c.first_name ?? "Cliente";
  const customerName =
    c.party_kind === "company"
      ? c.trade_name ?? c.legal_name ?? "Cliente"
      : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Cliente";

  const scheduled = new Date(job.scheduled_at);
  const variables: Record<string, string> = {
    customer_first_name: firstName,
    company_name: (company as { name: string | null } | null)?.name ?? "",
    appointment_date: scheduled.toISOString(),
    appointment_time: scheduled.toLocaleTimeString("es-ES", {
      timeZone: "Europe/Madrid",
      hour: "2-digit",
      minute: "2-digit",
    }),
    customer_address: customerAddress,
    technician_name: technicianName,
    confirm_url: confirmUrl,
  };

  // Plantilla: BD primero, sistema fallback
  let subject = "";
  let bodyHtml = "";
  const { data: tplRow } = await admin
    .from("email_templates")
    .select("subject, body_html")
    .eq("company_id", job.company_id)
    .eq("key", templateKey)
    .eq("is_active", true)
    .maybeSingle();
  if (tplRow) {
    const tp = tplRow as { subject: string; body_html: string };
    subject = renderTemplate(tp.subject, variables);
    bodyHtml = renderTemplate(tp.body_html, variables);
  } else {
    const sys = getSystemTemplateByKey(templateKey);
    if (!sys) return { ok: false, motivo: "sin_plantilla" };
    subject = renderTemplate(sys.subject, variables);
    bodyHtml = renderTemplate(sys.body_html, variables);
  }

  const csRow = (cs ?? {}) as {
    fiscal_legal_name?: string | null;
    fiscal_tax_id?: string | null;
    fiscal_street?: string | null;
    fiscal_email?: string | null;
    fiscal_phone?: string | null;
    fiscal_logo_url?: string | null;
    pdf_brand_color?: string | null;
  };
  const compRow = (company ?? {}) as {
    name?: string | null;
    logo_url?: string | null;
    primary_color?: string | null;
  };
  const legalName = csRow.fiscal_legal_name ?? compRow.name ?? "—";
  const fullHtml = buildEmailHtml({
    body_html: bodyHtml,
    company: {
      legal_name: legalName,
      tax_id: csRow.fiscal_tax_id ?? "—",
      address: csRow.fiscal_street ?? null,
      email: csRow.fiscal_email ?? null,
      phone: csRow.fiscal_phone ?? null,
    },
    branding: {
      company_name: legalName,
      logo_url: csRow.fiscal_logo_url ?? compRow.logo_url ?? null,
      brand_color: csRow.pdf_brand_color ?? compRow.primary_color ?? null,
    },
    kind: "transactional",
  });

  // Envío automático del sistema → usa el SMTP genérico de la empresa.
  // sendViaSmtp resuelve la cuenta (smtp_automated → smtp_company fallback)
  // y registra fila en email_outbox. Aquí persistimos también en email_sends
  // con los metadatos completos (customer_id, related_subject) para que
  // aparezca en el dashboard de mailing y en el módulo MAIL.
  const result = await sendViaSmtp({
    companyId: job.company_id,
    senderUserId: null, // sistema
    to: c.email,
    toName: customerName,
    subject,
    html: fullHtml,
    sendType: "automated",
    triggerEvent: "maintenance_reminder",
    relatedType: "maintenance",
    relatedId: job.id,
  });

  await admin.from("email_sends").insert({
    company_id: job.company_id,
    template_key: templateKey,
    to_email: c.email,
    to_name: customerName,
    customer_id: job.customer_id,
    // Antes se guardaba el NOMBRE de la empresa como from_email.
    from_email: (result.ok ? result.fromEmail : null) ?? "",
    from_name:
      (result.ok ? result.fromName : null) ??
      (company as { name: string | null } | null)?.name ??
      "Hidromanager",
    subject,
    body_html: fullHtml,
    kind: "transactional",
    status: result.ok ? "sent" : "failed",
    error_message: result.ok ? null : result.error,
    sent_at: result.ok ? new Date().toISOString() : null,
    related_subject_type: "maintenance",
    related_subject_id: job.id,
    send_type: "automated",
    trigger_event: "maintenance_reminder",
    from_account_type: result.ok ? result.accountType : null,
    resend_id: result.ok ? result.resend_id ?? null : null,
  });

  return result.ok ? { ok: true } : { ok: false, motivo: "fallo_envio", error: result.error };
}
