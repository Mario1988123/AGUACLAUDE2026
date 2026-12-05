import "server-only";

import { loadCompanyEmailContext } from "@/modules/mailing/company-context";
import { buildEmailHtml, renderTemplate } from "@/modules/mailing/templates";
import { getSystemTemplateByKey } from "@/modules/mailing/system-templates";
import { sendViaSmtp, taparSecretos, type TriggerEvent } from "@/modules/mailing/smtp";
import { OTP_VALIDEZ_MIN, enmascararCorreo } from "./nucleo";

/**
 * Correos de la firma a distancia, por el sistema de envío de siempre
 * (sendViaSmtp: Resend si la empresa lo tiene listo, si no su SMTP). Envíos de
 * SISTEMA: sirven sin sesión (página pública y cron).
 *
 * El enlace y el código se envían pero NO se guardan en claro en
 * email_outbox ni en email_sends (ocultarEnRegistro / taparSecretos).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export function esc(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface EnvioHtml {
  companyId: string;
  to: string;
  toName?: string | null;
  subject: string;
  bodyHtml: string;
  triggerEvent: TriggerEvent;
  contractId: string;
  templateKey: string;
  ocultar?: string[];
  attachments?: Array<{ filename: string; content: Buffer }>;
  senderUserId?: string | null;
}

export type ResultadoCorreo = { ok: true; outboxId: string } | { ok: false; error: string };

async function enviarHtml(admin: Admin, e: EnvioHtml): Promise<ResultadoCorreo> {
  const ctx = await loadCompanyEmailContext(e.companyId, admin);
  const html = buildEmailHtml({
    body_html: e.bodyHtml,
    company: ctx.company,
    branding: ctx.branding,
    kind: "transactional",
  });
  const res = await sendViaSmtp({
    companyId: e.companyId,
    senderUserId: e.senderUserId ?? null,
    to: e.to,
    toName: e.toName ?? undefined,
    subject: e.subject,
    html,
    sendType: "automated",
    triggerEvent: e.triggerEvent,
    relatedType: "contract",
    relatedId: e.contractId,
    attachments: e.attachments,
    ocultarEnRegistro: e.ocultar,
    // El enlace de firma va tapado en el registro: sin rastreo de clics, que
    // validaría el destino contra ese HTML tapado y daría 404.
    sinRastreo: !!e.ocultar?.length,
  });
  try {
    await admin.from("email_sends").insert({
      company_id: e.companyId,
      to_email: e.to,
      to_name: e.toName ?? null,
      from_email: ctx.company.email ?? "",
      from_name: ctx.company.legal_name,
      subject: taparSecretos(e.subject, e.ocultar),
      body_html: taparSecretos(html, e.ocultar),
      kind: "transactional",
      status: res.ok ? "sent" : "failed",
      error_message: res.ok ? null : res.error,
      sent_at: res.ok ? new Date().toISOString() : null,
      template_key: e.templateKey,
      related_subject_type: "contract",
      related_subject_id: e.contractId,
      send_type: "automated",
      trigger_event: e.triggerEvent,
      from_account_type: res.ok ? res.accountType : null,
      resend_id: res.ok ? res.resend_id ?? null : null,
    });
  } catch {
    /* el registro no rompe el envío */
  }
  return res.ok ? { ok: true, outboxId: res.outboxId } : { ok: false, error: res.error };
}

async function plantilla(admin: Admin, companyId: string, clave: string): Promise<{ subject: string; body: string } | null> {
  const { data } = await admin
    .from("email_templates")
    .select("subject, body_html")
    .eq("company_id", companyId)
    .eq("key", clave)
    .eq("is_active", true)
    .maybeSingle();
  if (data) return { subject: (data as { subject: string }).subject, body: (data as { body_html: string }).body_html };
  const sys = getSystemTemplateByKey(clave);
  return sys ? { subject: sys.subject, body: sys.body_html } : null;
}

/** Enlace para firmar (envío inicial, reenvío o recordatorio). */
export async function enviarCorreoEnlace(
  admin: Admin,
  a: {
    companyId: string;
    contractId: string;
    to: string;
    toName: string | null;
    contratoRef: string;
    signUrl: string;
    token: string;
    diasParaCaducar: number;
    recordatorio?: number;
    senderUserId?: string | null;
  },
): Promise<ResultadoCorreo> {
  const tpl = await plantilla(admin, a.companyId, "contract_send_remote_sign");
  if (!tpl) return { ok: false, error: "Falta la plantilla contract_send_remote_sign" };
  const ctx = await loadCompanyEmailContext(a.companyId, admin);
  const vars = {
    customer_first_name: esc((a.toName ?? "").split(" ")[0] ?? ""),
    company_name: esc(ctx.company.legal_name),
    contract_ref: esc(a.contratoRef),
    sign_url: a.signUrl,
    days_to_expire: String(a.diasParaCaducar),
  };
  const asunto = renderTemplate(tpl.subject, { ...vars, company_name: ctx.company.legal_name });
  const aviso =
    "<p style=\"font-size: 13px; color: #666;\">Al abrir el enlace te pediremos un código que enviaremos a este mismo correo. Nadie de la empresa te lo pedirá nunca.</p>";
  return enviarHtml(admin, {
    companyId: a.companyId,
    to: a.to,
    toName: a.toName,
    subject: a.recordatorio ? `Recordatorio: ${asunto}` : asunto,
    bodyHtml: renderTemplate(tpl.body, vars) + aviso,
    triggerEvent: "contract_sent",
    contractId: a.contractId,
    templateKey: "contract_send_remote_sign",
    ocultar: [a.signUrl, a.token],
    senderUserId: a.senderUserId,
  });
}

/** Código de un solo uso. */
export async function enviarCorreoCodigo(
  admin: Admin,
  a: { companyId: string; contractId: string; to: string; toName: string | null; codigo: string },
): Promise<ResultadoCorreo> {
  const ctx = await loadCompanyEmailContext(a.companyId, admin);
  const body = `
    <h2 style="margin: 0 0 16px 0; color: #222;">Tu código para firmar</h2>
    <p>Usa este código para abrir el contrato de <strong>${esc(ctx.company.legal_name)}</strong>:</p>
    <p style="font-size: 32px; letter-spacing: 8px; font-weight: bold; text-align: center; margin: 24px 0; font-family: monospace;">${a.codigo}</p>
    <p style="font-size: 13px; color: #666;">Caduca en ${OTP_VALIDEZ_MIN} minutos. Si no lo has pedido tú, ignora este correo: nadie podrá firmar sin él.</p>
  `;
  return enviarHtml(admin, {
    companyId: a.companyId,
    to: a.to,
    toName: a.toName,
    subject: `${a.codigo} es tu código para firmar con ${ctx.company.legal_name}`,
    bodyHtml: body,
    triggerEvent: "contract_sent",
    contractId: a.contractId,
    templateKey: "firma_remota_codigo",
    ocultar: [a.codigo],
  });
}

function bloqueHuella(codigo: string, sha: string): string {
  return `
    <p style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px 16px; margin: 16px 0; font-size: 12px; color: #334155;">
      <strong>Sobre:</strong> ${esc(codigo)}<br>
      <strong>Huella SHA-256 del PDF adjunto:</strong><br>
      <span style="font-family: monospace; word-break: break-all;">${esc(sha)}</span><br>
      <span style="color: #64748b;">El PDF adjunto incluye la hoja de firma y el certificado de evidencias. Si alguien cambia el fichero, su huella deja de coincidir con esta.</span>
    </p>`;
}

/**
 * Copias del documento final: firmante, correo de la empresa y comercial que
 * lo envió. Todas con el MISMO fichero y la huella visible.
 */
export async function enviarCopiasFirmadas(
  admin: Admin,
  a: {
    companyId: string;
    contractId: string;
    codigo: string;
    contratoRef: string;
    sha256: string;
    pdf: Uint8Array;
    firmante: { email: string; nombre: string | null };
    comercialUserId: string | null;
  },
): Promise<{
  firmante: ResultadoCorreo;
  empresa: Array<{ destino: string; resultado: ResultadoCorreo }>;
}> {
  const ctx = await loadCompanyEmailContext(a.companyId, admin);
  const adjunto = () => [{ filename: `contrato-${a.contratoRef}-firmado.pdf`, content: Buffer.from(a.pdf) }];

  // 1) Firmante: plantilla de la copia + huella.
  let firmante: ResultadoCorreo;
  try {
    const tpl = await plantilla(admin, a.companyId, "contract_signed_copy");
    const vars = {
      customer_first_name: esc((a.firmante.nombre ?? "").split(" ")[0] ?? ""),
      company_name: esc(ctx.company.legal_name),
      contract_ref: esc(a.contratoRef),
    };
    firmante = await enviarHtml(admin, {
      companyId: a.companyId,
      to: a.firmante.email,
      toName: a.firmante.nombre,
      subject: renderTemplate(tpl?.subject ?? "Tu contrato firmado con {{company_name}}", {
        ...vars,
        company_name: ctx.company.legal_name,
      }),
      bodyHtml: renderTemplate(tpl?.body ?? "<p>Adjuntamos tu contrato firmado.</p>", vars) + bloqueHuella(a.codigo, a.sha256),
      triggerEvent: "contract_signed",
      contractId: a.contractId,
      templateKey: "contract_signed_copy",
      attachments: adjunto(),
    });
  } catch (e) {
    firmante = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  // 2) Empresa y comercial (sin repetir direcciones ni volver al firmante).
  const destinos: string[] = [];
  const anadir = (d: string | null | undefined) => {
    const x = d?.trim().toLowerCase();
    if (x && x.includes("@") && x !== a.firmante.email.toLowerCase() && !destinos.includes(x)) destinos.push(x);
  };
  anadir(ctx.company.email);
  if (a.comercialUserId) {
    try {
      const { data } = await admin.auth.admin.getUserById(a.comercialUserId);
      anadir((data as { user?: { email?: string | null } } | null)?.user?.email ?? null);
    } catch {
      /* sin correo del comercial */
    }
  }
  const empresa: Array<{ destino: string; resultado: ResultadoCorreo }> = [];
  for (const destino of destinos) {
    let resultado: ResultadoCorreo;
    try {
      resultado = await enviarHtml(admin, {
        companyId: a.companyId,
        to: destino,
        subject: `Contrato ${a.contratoRef} firmado a distancia`,
        bodyHtml: `
          <h2 style="margin: 0 0 16px 0; color: #222;">Contrato firmado a distancia</h2>
          <p>${esc(a.firmante.nombre ?? a.firmante.email)} (${esc(enmascararCorreo(a.firmante.email))}) ha firmado el contrato <strong>${esc(a.contratoRef)}</strong>.</p>
          <p>Adjuntamos la misma copia que ha recibido el cliente.</p>
          ${bloqueHuella(a.codigo, a.sha256)}`,
        triggerEvent: "contract_signed",
        contractId: a.contractId,
        templateKey: "firma_remota_copia_empresa",
        attachments: adjunto(),
      });
    } catch (e) {
      resultado = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    empresa.push({ destino, resultado });
  }
  return { firmante, empresa };
}
