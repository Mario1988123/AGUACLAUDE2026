import { type NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { verifyCronAuth } from "@/shared/lib/auth/cron";
import { companiesWithModuleDisabled } from "@/shared/lib/auth/module-guard";
import { sendViaSmtp } from "@/modules/mailing/smtp";
import { renderTemplate, buildEmailHtml } from "@/modules/mailing/templates";
import { getSystemTemplateByKey } from "@/modules/mailing/system-templates";
import { ensureConfirmationToken } from "@/modules/maintenance/public-confirmation-actions";
import { startCronRun } from "@/shared/lib/cron/telemetry";
import { notifyByRoles } from "@/modules/notifications/notifier";
import {
  ESTADOS_SIN_CERRAR,
  KIND_SIN_TECNICO,
  KIND_VENCIDA,
  ROLES_OFICINA_MANT,
  destinoRecordatorio,
  pendientesDeAviso,
  tituloSinTecnico,
  tituloVencida,
} from "@/modules/maintenance/avisos-visitas";
import { inicioDiaMadridUtc } from "@/modules/scheduling/fechas-madrid";
import {
  MOTIVO_SIN_EMPRESAS,
  empresasEnServicio,
  idsParaFiltro,
} from "@/shared/lib/empresas/en-servicio";
import {
  claveDiaMadrid,
  rangoDiaMadridUtc,
  sumarDiasClave,
} from "@/modules/scheduling/fechas-madrid";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Cron diario que busca mantenimientos y envía dos tipos de recordatorios
 * por email al cliente:
 *
 *  1. **14 días antes** — para jobs `scheduled` con scheduled_at ∈ [13d, 15d].
 *     Plantilla `maintenance_confirm_request`. Permite al cliente confirmar,
 *     elegir otra fecha o posponer (vía deep-link público /m/[token]).
 *
 *  2. **Víspera** — para jobs `scheduled` cuyo día natural de Madrid es
 *     MAÑANA. Plantilla `maintenance_day_before`. Permite reconfirmar o
 *     posponer. (Auditoría 2026-10-01, I34: antes era la ventana
 *     [ahora+23 h, ahora+25 h] y, con el cron una vez al día a las 09:00 UTC,
 *     solo avisaba de las visitas de 10:00 a 12:00; una a las 16:00 no recibía
 *     aviso nunca.)
 *
 * Idempotente: cada job tiene `customer_reminder_sent_at` y
 * `customer_day_before_sent_at` que evitan duplicados.
 *
 * Sin técnico asignado NO se escribe al cliente (superauditoría 2026-12-03,
 * I2): en su lugar se avisa a administración y dirección técnica una sola vez
 * por visita. Además, aviso de visitas vencidas sin cerrar (una vez por visita).
 *
 * Auth: header `x-cron-secret` o `Authorization: Bearer CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronAuth(req);
  if (denied) return denied;

  const tracker = await startCronRun("maintenance-reminders");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const stats = {
    confirm_request: 0,
    day_before: 0,
    errors: 0,
    sin_tecnico_avisadas: 0,
    vencidas_avisadas: 0,
  };
  // Visitas sin técnico que se avisarán a la oficina (de las dos secciones).
  const sinTecnico: Array<{ id: string; company_id: string; scheduled_at: string }> = [];
  // Empresas EN SERVICIO (trial o active): las pausadas y las de baja no
  // generan nada automático (Mario 2026-11-28). Falla cerrado.
  const enServicio = await empresasEnServicio(admin).catch((e) => {
    tracker.error("empresas-en-servicio", e);
    return null;
  });
  if (!enServicio) {
    await tracker.finish({ ok: false, summary: { abortado: MOTIVO_SIN_EMPRESAS } });
    return NextResponse.json({ ok: false, error: MOTIVO_SIN_EMPRESAS }, { status: 500 });
  }
  const EN = idsParaFiltro(enServicio);


  // Empresas que han DESACTIVADO el módulo maintenance: no enviarles
  // recordatorios de visitas (degradación suave del módulo OFF).
  const maintenanceDisabled = await companiesWithModuleDisabled("maintenance");

  // === 1) Recordatorio "confirma tu próxima visita" (14 días antes) ===
  try {
    const from = new Date(Date.now() + 13 * 86400_000);
    const to = new Date(Date.now() + 15 * 86400_000);
    const { data: jobs } = await admin
      .from("maintenance_jobs")
      .select("id, company_id, customer_id, scheduled_at, technician_user_id")
      .eq("status", "scheduled")
      .is("customer_reminder_sent_at", null)
      .gte("scheduled_at", from.toISOString())
      .lte("scheduled_at", to.toISOString())
      .in("company_id", EN)
      .limit(200);
    for (const j of (jobs ?? []) as Array<{
      id: string;
      company_id: string;
      customer_id: string;
      scheduled_at: string;
      technician_user_id: string | null;
    }>) {
      if (maintenanceDisabled.has(j.company_id)) continue;
      if (destinoRecordatorio(j) === "oficina_sin_tecnico") {
        sinTecnico.push(j);
        continue;
      }
      const sent = await sendMaintenanceReminder(
        admin,
        j,
        "maintenance_confirm_request",
      );
      if (sent) {
        await admin
          .from("maintenance_jobs")
          .update({ customer_reminder_sent_at: new Date().toISOString() })
          .eq("id", j.id);
        stats.confirm_request++;
      } else {
        stats.errors++;
      }
    }
  } catch (e) {
    tracker.error("confirm-request-14d", e);
  }

  // === 2) Recordatorio víspera (24h antes) ===
  try {
    // Día natural de mañana en Madrid, completo.
    const manana = sumarDiasClave(claveDiaMadrid(new Date()), 1);
    const { desde, hasta } = rangoDiaMadridUtc(manana);
    const { data: jobs, error: errJobs } = await admin
      .from("maintenance_jobs")
      .select("id, company_id, customer_id, scheduled_at, technician_user_id")
      .eq("status", "scheduled")
      .is("customer_day_before_sent_at", null)
      .gte("scheduled_at", desde)
      .lt("scheduled_at", hasta)
      .in("company_id", EN)
      .limit(500);
    if (errJobs) throw new Error(errJobs.message);
    for (const j of (jobs ?? []) as Array<{
      id: string;
      company_id: string;
      customer_id: string;
      scheduled_at: string;
      technician_user_id: string | null;
    }>) {
      if (maintenanceDisabled.has(j.company_id)) continue;
      if (destinoRecordatorio(j) === "oficina_sin_tecnico") {
        sinTecnico.push(j);
        continue;
      }
      const sent = await sendMaintenanceReminder(
        admin,
        j,
        "maintenance_day_before",
      );
      if (sent) {
        await admin
          .from("maintenance_jobs")
          .update({ customer_day_before_sent_at: new Date().toISOString() })
          .eq("id", j.id);
        stats.day_before++;
      } else {
        stats.errors++;
      }
    }
  } catch (e) {
    tracker.error("day-before", e);
  }

  // === 3) Visitas a 14 días o mañana SIN técnico → aviso a la oficina ===
  try {
    stats.sin_tecnico_avisadas = await avisarOficinaUnaVez(
      admin,
      KIND_SIN_TECNICO,
      sinTecnico,
      tituloSinTecnico,
      "Asigna un técnico. Al cliente no se le escribe hasta que tenga técnico.",
    );
  } catch (e) {
    tracker.error("sin-tecnico", e);
  }

  // === 4) Visitas vencidas sin cerrar → aviso a la oficina (una vez) ===
  try {
    const hoy = inicioDiaMadridUtc(claveDiaMadrid(new Date()));
    const { data: vencidas, error: errV } = await admin
      .from("maintenance_jobs")
      .select("id, company_id, scheduled_at")
      .in("status", ESTADOS_SIN_CERRAR)
      .lt("scheduled_at", hoy)
      .in("company_id", EN)
      .order("scheduled_at", { ascending: true })
      .limit(500);
    if (errV) throw new Error(errV.message);
    const filas = ((vencidas ?? []) as Array<{ id: string; company_id: string; scheduled_at: string }>)
      .filter((j) => !maintenanceDisabled.has(j.company_id));
    stats.vencidas_avisadas = await avisarOficinaUnaVez(
      admin,
      KIND_VENCIDA,
      filas,
      tituloVencida,
      "Ciérrala, reprográmala o cancélala.",
    );
  } catch (e) {
    tracker.error("vencidas", e);
  }

  await tracker.finish({ summary: stats });
  return NextResponse.json({ ok: true, stats });
}

/**
 * Avisa a administración y dirección técnica de cada visita UNA sola vez: si
 * ya existe una notificación de ese tipo para la visita (de cualquier día), no
 * se repite. Devuelve cuántas visitas se han avisado.
 */
async function avisarOficinaUnaVez(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  kind: string,
  visitas: Array<{ id: string; company_id: string; scheduled_at: string }>,
  titulo: (scheduledAt: string) => string,
  cuerpo: string,
): Promise<number> {
  if (visitas.length === 0) return 0;
  const ids = visitas.map((v) => v.id);
  const ya: Array<string | null> = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin
      .from("notifications")
      .select("subject_id")
      .eq("kind", kind)
      .in("subject_id", ids.slice(i, i + 100));
    // Sin poder comprobar no se avisa: mejor un aviso de menos que repetidos.
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ subject_id: string | null }>) ya.push(r.subject_id);
  }
  const pendientes = new Set(pendientesDeAviso(ids, ya));
  let n = 0;
  for (const v of visitas) {
    if (!pendientes.has(v.id)) continue;
    pendientes.delete(v.id);
    await notifyByRoles(v.company_id, ROLES_OFICINA_MANT, {
      kind,
      severity: "warning",
      title: titulo(v.scheduled_at),
      body: cuerpo,
      subject_type: "maintenance",
      subject_id: v.id,
      action_url: `/mantenimientos/${v.id}`,
    });
    n++;
  }
  return n;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function sendMaintenanceReminder(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  job: {
    id: string;
    company_id: string;
    customer_id: string;
    scheduled_at: string;
    technician_user_id: string | null;
  },
  templateKey: "maintenance_confirm_request" | "maintenance_day_before",
): Promise<boolean> {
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
  if (!c?.email) return false;

  // RGPD — data_processing
  const { data: dp } = await admin
    .from("customer_consents")
    .select("granted")
    .eq("customer_id", job.customer_id)
    .eq("kind", "data_processing")
    .order("granted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (dp && (dp as { granted: boolean }).granted === false) return false;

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

  // Dirección principal
  const { data: addr } = await admin
    .from("addresses")
    .select("street_type, street, street_number, postal_code, city")
    .eq("customer_id", job.customer_id)
    .eq("is_primary", true)
    .maybeSingle();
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
  if (!token) return false;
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
    if (!sys) return false;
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

  return result.ok;
}
