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
  /** null en el alta a distancia antes de que exista el contrato. */
  contractId: string | null;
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
    relatedType: e.contractId ? "contract" : undefined,
    relatedId: e.contractId ?? undefined,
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
      related_subject_type: e.contractId ? "contract" : null,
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
    contractId: string | null;
    to: string;
    toName: string | null;
    contratoRef: string;
    signUrl: string;
    token: string;
    diasParaCaducar: number;
    recordatorio?: number;
    senderUserId?: string | null;
    /** Prueba gratuita a distancia: no hay contrato que firmar (Mario 2026-12-05). */
    prueba?: boolean;
  },
): Promise<ResultadoCorreo> {
  if (a.prueba) return enviarCorreoEnlacePrueba(admin, a);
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

/** Enlace de una PRUEBA GRATUITA a distancia (sin plantilla de contrato). */
async function enviarCorreoEnlacePrueba(
  admin: Admin,
  a: {
    companyId: string;
    to: string;
    toName: string | null;
    signUrl: string;
    token: string;
    diasParaCaducar: number;
    recordatorio?: number;
    senderUserId?: string | null;
  },
): Promise<ResultadoCorreo> {
  const ctx = await loadCompanyEmailContext(a.companyId, admin);
  const nombre = (a.toName ?? "").split(" ")[0] ?? "";
  const asunto = `Tu prueba gratuita con ${ctx.company.legal_name}`;
  const body = `
    <h2 style="margin: 0 0 16px 0; color: #222;">${nombre ? `Hola, ${esc(nombre)}` : "Hola"}</h2>
    <p><strong>${esc(ctx.company.legal_name)}</strong> te ha preparado una prueba gratuita. Para que la agendemos, rellena tus datos y la dirección de instalación y confirma que estás conforme con las condiciones de la prueba.</p>
    <p style="margin: 24px 0;"><a href="${a.signUrl}" style="background: #0f8285; color: #fff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">Ver mi prueba gratuita</a></p>
    <p style="font-size: 13px; color: #666;">No tiene coste ni te compromete a nada. El enlace vale ${a.diasParaCaducar} ${a.diasParaCaducar === 1 ? "día" : "días"}.</p>
    <p style="font-size: 13px; color: #666;">Al abrir el enlace te pediremos un código que enviaremos a este mismo correo. Nadie de la empresa te lo pedirá nunca.</p>
  `;
  return enviarHtml(admin, {
    companyId: a.companyId,
    to: a.to,
    toName: a.toName,
    subject: a.recordatorio ? `Recordatorio: ${asunto}` : asunto,
    bodyHtml: body,
    triggerEvent: "contract_sent",
    contractId: null,
    templateKey: "firma_remota_prueba_enlace",
    ocultar: [a.signUrl, a.token],
    senderUserId: a.senderUserId,
  });
}

/** Código de un solo uso. */
export async function enviarCorreoCodigo(
  admin: Admin,
  a: { companyId: string; contractId: string | null; to: string; toName: string | null; codigo: string; prueba?: boolean },
): Promise<ResultadoCorreo> {
  const ctx = await loadCompanyEmailContext(a.companyId, admin);
  const body = `
    <h2 style="margin: 0 0 16px 0; color: #222;">${a.prueba ? "Tu código" : "Tu código para firmar"}</h2>
    <p>Usa este código para abrir ${a.prueba ? "tu prueba gratuita con" : "el contrato de"} <strong>${esc(ctx.company.legal_name)}</strong>:</p>
    <p style="font-size: 32px; letter-spacing: 8px; font-weight: bold; text-align: center; margin: 24px 0; font-family: monospace;">${a.codigo}</p>
    <p style="font-size: 13px; color: #666;">Caduca en ${OTP_VALIDEZ_MIN} minutos. Si no lo has pedido tú, ignora este correo: nadie podrá firmar sin él.</p>
  `;
  return enviarHtml(admin, {
    companyId: a.companyId,
    to: a.to,
    toName: a.toName,
    subject: a.prueba
      ? `${a.codigo} es tu código para tu prueba gratuita con ${ctx.company.legal_name}`
      : `${a.codigo} es tu código para firmar con ${ctx.company.legal_name}`,
    bodyHtml: body,
    triggerEvent: "contract_sent",
    contractId: a.contractId,
    templateKey: "firma_remota_codigo",
    ocultar: [a.codigo],
  });
}

function bloqueHuella(codigo: string, sha: string, urlVerificacion: string | null): string {
  const verificar = urlVerificacion
    ? `<br><span style="color: #64748b;">Puedes comprobarlo en <a href="${esc(urlVerificacion)}">${esc(urlVerificacion)}</a>.</span>`
    : "";
  return `
    <p style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px 16px; margin: 16px 0; font-size: 12px; color: #334155;">
      <strong>Sobre:</strong> ${esc(codigo)}<br>
      <strong>Huella SHA-256 del PDF adjunto:</strong><br>
      <span style="font-family: monospace; word-break: break-all;">${esc(sha)}</span><br>
      <span style="color: #64748b;">El PDF adjunto incluye la hoja de firma y el certificado de evidencias. Si alguien cambia el fichero, su huella deja de coincidir con esta.</span>${verificar}
    </p>`;
}

/**
 * Desistimiento en el correo de copia (P9 de Mario; arts. 98.7 y 102
 * TRLGDCU). La información completa y el formulario van en el PDF adjunto.
 */
export function bloqueDesistimiento(a: {
  emailEmpresa: string | null;
  solicitudExpresa: boolean | null;
}): string {
  const como = a.emailEmpresa
    ? `envíanos el formulario (o cualquier declaración clara) a <a href="mailto:${esc(a.emailEmpresa)}">${esc(a.emailEmpresa)}</a>`
    : "envíanos el formulario o cualquier declaración clara por escrito";
  const inicio =
    a.solicitudExpresa === true
      ? "<br>Has pedido que la instalación empiece antes de que acabe ese plazo: si desistes después, pagarás solo la parte del servicio ya prestada."
      : a.solicitudExpresa === false
        ? "<br>No has pedido empezar antes: la instalación se hará cuando acabe ese plazo."
        : "";
  return `
    <p style="border-left: 3px solid #0f8285; padding: 4px 12px; margin: 16px 0; font-size: 13px; color: #334155;">
      <strong>Derecho de desistimiento.</strong> Tienes 14 días naturales para desistir del contrato sin dar explicaciones. Las últimas páginas del PDF adjunto contienen la información completa y el formulario de desistimiento. Para desistir, ${como} antes de que acabe el plazo.${inicio}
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
    /** null en la prueba gratuita a distancia. */
    contractId: string | null;
    codigo: string;
    contratoRef: string;
    sha256: string;
    pdf: Uint8Array;
    firmante: { email: string; nombre: string | null };
    comercialUserId: string | null;
    urlVerificacion?: string | null;
    /** Solicitud expresa de inicio en el plazo de desistimiento (null = sobre antiguo). */
    solicitudExpresa?: boolean | null;
    /** Conformidad con una prueba gratuita a distancia (sin contrato ni desistimiento). */
    prueba?: boolean;
  },
): Promise<{
  firmante: ResultadoCorreo;
  empresa: Array<{ destino: string; resultado: ResultadoCorreo }>;
}> {
  const ctx = await loadCompanyEmailContext(a.companyId, admin);
  const adjunto = () => [
    {
      filename: a.prueba ? `prueba-gratuita-${a.codigo}-conformidad.pdf` : `contrato-${a.contratoRef}-firmado.pdf`,
      content: Buffer.from(a.pdf),
    },
  ];

  // 1) Firmante: plantilla de la copia + huella.
  let firmante: ResultadoCorreo;
  if (a.prueba) {
    try {
      firmante = await enviarHtml(admin, {
        companyId: a.companyId,
        to: a.firmante.email,
        toName: a.firmante.nombre,
        subject: `Tu prueba gratuita con ${ctx.company.legal_name}: condiciones aceptadas`,
        bodyHtml:
          `<p>Hola${a.firmante.nombre ? `, ${esc((a.firmante.nombre ?? "").split(" ")[0] ?? "")}` : ""}.</p>` +
          `<p>Adjuntamos las condiciones de la prueba gratuita que has aceptado con <strong>${esc(ctx.company.legal_name)}</strong>. ` +
          "La empresa revisará tus datos y te llamará para acordar el día de la instalación.</p>" +
          bloqueHuella(a.codigo, a.sha256, a.urlVerificacion ?? null),
        triggerEvent: "contract_signed",
        contractId: null,
        templateKey: "firma_remota_prueba_copia",
        attachments: adjunto(),
      });
    } catch (e) {
      firmante = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  } else try {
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
      bodyHtml:
        renderTemplate(tpl?.body ?? "<p>Adjuntamos tu contrato firmado.</p>", vars) +
        bloqueDesistimiento({ emailEmpresa: ctx.company.email ?? null, solicitudExpresa: a.solicitudExpresa ?? null }) +
        bloqueHuella(a.codigo, a.sha256, a.urlVerificacion ?? null),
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
        subject: a.prueba ? `${a.contratoRef} aceptada a distancia` : `Contrato ${a.contratoRef} firmado a distancia`,
        bodyHtml: a.prueba
          ? `
          <h2 style="margin: 0 0 16px 0; color: #222;">Prueba gratuita aceptada a distancia</h2>
          <p>${esc(a.firmante.nombre ?? a.firmante.email)} (${esc(enmascararCorreo(a.firmante.email))}) ha aceptado las condiciones de la <strong>${esc(a.contratoRef.toLowerCase())}</strong>.</p>
          <p>Adjuntamos la misma copia que ha recibido el cliente. La prueba se crea al confirmar el alta en «Altas por confirmar».</p>
          ${bloqueHuella(a.codigo, a.sha256, a.urlVerificacion ?? null)}`
          : `
          <h2 style="margin: 0 0 16px 0; color: #222;">Contrato firmado a distancia</h2>
          <p>${esc(a.firmante.nombre ?? a.firmante.email)} (${esc(enmascararCorreo(a.firmante.email))}) ha firmado el contrato <strong>${esc(a.contratoRef)}</strong>.</p>
          <p>Adjuntamos la misma copia que ha recibido el cliente.</p>
          ${
            a.solicitudExpresa === true
              ? "<p><strong>Ha solicitado expresamente</strong> que la instalación empiece durante el plazo de desistimiento (14 días).</p>"
              : a.solicitudExpresa === false
                ? "<p><strong>NO ha solicitado</strong> empezar durante el plazo de desistimiento: no se puede instalar hasta que pasen 14 días naturales desde la firma.</p>"
                : ""
          }
          ${bloqueHuella(a.codigo, a.sha256, a.urlVerificacion ?? null)}`,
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
