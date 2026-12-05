"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession, type SessionClaims } from "@/shared/lib/auth/session";
import { parseOrFriendly } from "@/shared/lib/zod-friendly";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  CADUCIDAD_DIAS,
  estadoEfectivo,
  estaPendiente,
  fechaCaducidad,
  firmaRemotaPermitida,
  generarCodigoSobre,
  generarToken,
  hashToken,
  type EstadoSobre,
} from "@/modules/firma-remota/nucleo";

/**
 * Firma a distancia desde la ficha del contrato (lado empresa).
 * docs/DISENO_FIRMA_REMOTA.md fases 1 y 2: el token se guarda como hash (y
 * cifrado, para recordatorios y «Copiar enlace»), caduca a los 7 días, se
 * puede reenviar (el enlace anterior muere) y anular. Solo alquileres y
 * pruebas gratuitas (Mario 2026-12-05).
 *
 * Escrituras con el cliente admin + company_id + comprobación de permiso.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const ESTADOS_ENVIABLES = ["draft", "pending_data", "pending_signature"];

function puedeEnviar(s: SessionClaims): boolean {
  return (
    s.is_superadmin ||
    s.roles.includes("company_admin") ||
    s.roles.includes("commercial_director") ||
    s.roles.includes("sales_rep")
  );
}

/** Admin y director ven y gestionan todos; el comercial, los que envió él. */
function veTodos(s: SessionClaims): boolean {
  return s.is_superadmin || s.roles.includes("company_admin") || s.roles.includes("commercial_director");
}

async function esDePruebaGratuita(admin: Admin, companyId: string, contractId: string): Promise<boolean> {
  const [{ count: porPrueba }, { count: porInstalacion }] = await Promise.all([
    admin
      .from("free_trials")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .eq("generated_contract_id", contractId),
    admin
      .from("installations")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .eq("contract_id", contractId)
      .eq("kind", "free_trial")
      .is("deleted_at", null),
  ]);
  return (porPrueba ?? 0) > 0 || (porInstalacion ?? 0) > 0;
}

/** ¿Se puede mandar este contrato a firmar a distancia? (para pintar el botón) */
export async function firmaRemotaDisponible(
  contractId: string,
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeEnviar(session)) return { ok: false, motivo: "Sin permisos" };
    const admin = createAdminClient() as Admin;
    const { data } = await admin
      .from("contracts")
      .select("plan_type, status")
      .eq("id", contractId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    const c = data as { plan_type: string | null; status: string } | null;
    if (!c) return { ok: false, motivo: "Contrato no encontrado" };
    if (!ESTADOS_ENVIABLES.includes(c.status)) return { ok: false, motivo: "El contrato ya no está pendiente de firma" };
    return firmaRemotaPermitida({
      plan_type: c.plan_type,
      de_prueba_gratuita: c.plan_type === "cash" ? await esDePruebaGratuita(admin, session.company_id, contractId) : false,
    });
  } catch {
    return { ok: false, motivo: "No disponible" };
  }
}

async function cifrarToken(token: string): Promise<string | null> {
  try {
    const { encryptSecret } = await import("@/modules/mailing/encryption");
    return encryptSecret(token) || null;
  } catch {
    // Sin ENCRYPTION_KEY: el enlace funciona, pero no habrá recordatorios ni «Copiar enlace» después.
    return null;
  }
}

async function urlFirma(token: string): Promise<string> {
  const { siteBaseUrl } = await import("@/shared/lib/site-url");
  return `${siteBaseUrl()}/firmar-contrato/${token}`;
}

interface SobreInterno {
  id: string;
  company_id: string;
  contract_id: string;
  codigo: string | null;
  estado: string | null;
  signer_email: string;
  signer_name: string | null;
  sent_by_user_id: string | null;
  signed_at: string | null;
  cancelled_at: string | null;
  expires_at: string;
  opened_at: string | null;
  documento_presentado_id: string | null;
  token_cifrado?: string | null;
}

const COLS_SOBRE_INTERNO =
  "id, company_id, contract_id, codigo, estado, signer_email, signer_name, sent_by_user_id, signed_at, cancelled_at, expires_at, opened_at, documento_presentado_id";

/**
 * Pone un token nuevo al sobre (el anterior deja de valer), reinicia la
 * caducidad y los recordatorios, revoca sesiones y manda el correo.
 */
async function emitirEnlace(
  admin: Admin,
  session: SessionClaims,
  sobre: SobreInterno,
  contratoRef: string,
  tipoEvento: "enlace_enviado" | "reenviado",
): Promise<{ sign_url: string; correo_ok: boolean; correo_error: string | null }> {
  const token = generarToken();
  const ahora = new Date();
  const expira = fechaCaducidad(ahora);
  const { error } = await admin
    .from("contract_remote_signatures")
    .update({
      token: null,
      token_hash: hashToken(token),
      token_cifrado: await cifrarToken(token),
      sent_at: ahora.toISOString(),
      expires_at: expira.toISOString(),
      estado: "enviado",
      opened_at: null,
      verificado_email_at: null,
      recordatorios_enviados: 0,
      ultimo_recordatorio_at: null,
      // Documento nuevo: si el contrato cambió, el firmante verá el actual.
      documento_presentado_id: null,
      documento_presentado_sha256: null,
    })
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .is("signed_at", null)
    .is("cancelled_at", null);
  if (error) throw new Error(error.message);

  const { revocarSesiones } = await import("@/modules/firma-remota/sesion-servidor");
  const { registrarEventoFirmaSeguro } = await import("@/modules/firma-remota/eventos-servidor");
  await revocarSesiones(admin, sobre.company_id, sobre.id);
  if (sobre.documento_presentado_id) {
    await registrarEventoFirmaSeguro(admin, {
      companyId: sobre.company_id,
      sobreId: sobre.id,
      tipo: "documento_sustituido",
      actor: "empresa",
      actorUserId: session.user_id,
      datos: { document_id: sobre.documento_presentado_id },
    });
  }

  const signUrl = await urlFirma(token);
  const { enviarCorreoEnlace } = await import("@/modules/firma-remota/correo-servidor");
  let correo: { ok: true; outboxId: string } | { ok: false; error: string };
  try {
    correo = await enviarCorreoEnlace(admin, {
      companyId: sobre.company_id,
      contractId: sobre.contract_id,
      to: sobre.signer_email,
      toName: sobre.signer_name,
      contratoRef,
      signUrl,
      token,
      diasParaCaducar: CADUCIDAD_DIAS,
      senderUserId: session.user_id,
    });
  } catch (e) {
    correo = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  await registrarEventoFirmaSeguro(admin, {
    companyId: sobre.company_id,
    sobreId: sobre.id,
    tipo: tipoEvento,
    actor: "empresa",
    actorUserId: session.user_id,
    datos: {
      destino: sobre.signer_email,
      caduca: expira.toISOString(),
      correo_ok: correo.ok,
      ...(correo.ok ? { outbox_id: correo.outboxId } : { error: correo.error.slice(0, 200) }),
    },
  });
  return { sign_url: signUrl, correo_ok: correo.ok, correo_error: correo.ok ? null : correo.error };
}

const sendSchema = z.object({
  contract_id: z.string().uuid(),
  signer_email: z.string().trim().email(),
  signer_name: z.string().trim().min(1).max(120).nullish(),
});

/**
 * Crea el sobre y manda el enlace. Si ya hay uno pendiente para el contrato,
 * se reenvía ese (token nuevo; el enlace anterior deja de valer).
 */
export async function sendContractForRemoteSignAction(
  input: unknown,
): Promise<
  | { ok: true; sign_url: string; correo_ok: boolean; correo_error: string | null }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!puedeEnviar(session)) return { ok: false, error: "Sin permisos" };
    const parsed = parseOrFriendly(sendSchema, input, "Firma remota");
    const admin = createAdminClient() as Admin;

    const { data: row } = await admin
      .from("contracts")
      .select("id, status, plan_type, reference_code")
      .eq("id", parsed.contract_id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (!row) return { ok: false, error: "Contrato no encontrado" };
    const c = row as { id: string; status: string; plan_type: string | null; reference_code: string | null };
    if (!ESTADOS_ENVIABLES.includes(c.status)) {
      return { ok: false, error: `El contrato está en estado ${c.status}, no se puede enviar a firmar.` };
    }
    const permitido = firmaRemotaPermitida({
      plan_type: c.plan_type,
      de_prueba_gratuita: c.plan_type === "cash" ? await esDePruebaGratuita(admin, session.company_id, c.id) : false,
    });
    if (!permitido.ok) return { ok: false, error: permitido.motivo };

    // ¿Ya hay un sobre pendiente? Se reenvía ese en lugar de crear otro.
    const { data: activos } = await admin
      .from("contract_remote_signatures")
      .select(COLS_SOBRE_INTERNO)
      .eq("contract_id", c.id)
      .eq("company_id", session.company_id)
      .is("signed_at", null)
      .is("cancelled_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("sent_at", { ascending: false })
      .limit(1);
    let sobre = ((activos ?? []) as SobreInterno[])[0] ?? null;
    let sobreNuevo = false;
    const email = parsed.signer_email.toLowerCase();
    if (sobre && !veTodos(session) && sobre.sent_by_user_id !== session.user_id) {
      return { ok: false, error: "Ya hay un envío pendiente de otra persona para este contrato." };
    }
    if (sobre && sobre.signer_email !== email) {
      // Cambio de correo: el sobre anterior se anula y se crea otro.
      await anularSobre(admin, session, sobre, "Cambio de correo del firmante");
      sobre = null;
    }

    if (!sobre) {
      const { registrarEventoFirmaSeguro } = await import("@/modules/firma-remota/eventos-servidor");
      let creado: SobreInterno | null = null;
      for (let i = 0; i < 3 && !creado; i++) {
        const { data, error } = await admin
          .from("contract_remote_signatures")
          .insert({
            company_id: session.company_id,
            contract_id: c.id,
            token: null,
            // Hash provisional: emitirEnlace pone el definitivo enseguida.
            token_hash: hashToken(generarToken()),
            codigo: generarCodigoSobre(),
            estado: "enviado",
            signer_email: email,
            signer_name: parsed.signer_name ?? null,
            sent_by_user_id: session.user_id,
            expires_at: fechaCaducidad(new Date()).toISOString(),
          })
          .select(COLS_SOBRE_INTERNO)
          .single();
        if (!error) creado = data as SobreInterno;
        else if ((error as { code?: string }).code !== "23505") return { ok: false, error: error.message };
      }
      if (!creado) return { ok: false, error: "No se pudo crear el envío" };
      sobre = creado;
      sobreNuevo = true;
      await registrarEventoFirmaSeguro(admin, {
        companyId: session.company_id,
        sobreId: sobre.id,
        tipo: "sobre_creado",
        actor: "empresa",
        actorUserId: session.user_id,
        datos: { contrato: c.reference_code, plan_type: c.plan_type, destino: email },
      });
    }

    const r = await emitirEnlace(admin, session, sobre, c.reference_code ?? "", sobreNuevo ? "enlace_enviado" : "reenviado");

    try {
      await admin.from("events").insert({
        company_id: session.company_id,
        subject_type: "contract",
        subject_id: c.id,
        kind: "contract.remote_sign_sent",
        payload: { email, sobre: sobre.codigo },
        actor_user_id: session.user_id,
      });
    } catch {
      /* informativo */
    }

    revalidatePath(`/contratos/${c.id}`);
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

async function cargarSobreGestionable(
  admin: Admin,
  session: SessionClaims,
  sobreId: string,
): Promise<SobreInterno | null> {
  if (!session.company_id) return null;
  const { data } = await admin
    .from("contract_remote_signatures")
    .select(`${COLS_SOBRE_INTERNO}, token_cifrado`)
    .eq("id", sobreId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  const s = data as SobreInterno | null;
  if (!s) return null;
  if (!veTodos(session) && s.sent_by_user_id !== session.user_id) return null;
  return s;
}

const idSchema = z.object({ sobre_id: z.string().uuid() });

export async function reenviarFirmaRemotaAction(
  input: unknown,
): Promise<{ ok: true; sign_url: string; correo_ok: boolean; correo_error: string | null } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeEnviar(session)) return { ok: false, error: "Sin permisos" };
    const parsed = parseOrFriendly(idSchema, input, "Reenviar");
    const admin = createAdminClient() as Admin;
    const sobre = await cargarSobreGestionable(admin, session, parsed.sobre_id);
    if (!sobre) return { ok: false, error: "Envío no encontrado" };
    const estado = estadoEfectivo(sobre, new Date());
    if (estado === "firmado") return { ok: false, error: "Ya está firmado." };
    if (estado === "anulado") return { ok: false, error: "Está anulado: envía uno nuevo." };
    const { data: c } = await admin
      .from("contracts")
      .select("status, reference_code")
      .eq("id", sobre.contract_id)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    const cc = c as { status: string; reference_code: string | null } | null;
    if (!cc || !ESTADOS_ENVIABLES.includes(cc.status)) {
      return { ok: false, error: "El contrato ya no está pendiente de firma." };
    }
    const r = await emitirEnlace(admin, session, sobre, cc.reference_code ?? "", "reenviado");
    revalidatePath(`/contratos/${sobre.contract_id}`);
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

async function anularSobre(admin: Admin, session: SessionClaims, sobre: SobreInterno, motivo: string): Promise<boolean> {
  const { data, error } = await admin
    .from("contract_remote_signatures")
    .update({
      cancelled_at: new Date().toISOString(),
      cancellation_reason: motivo,
      estado: "anulado",
      anulado_por: session.user_id,
    })
    .eq("id", sobre.id)
    .eq("company_id", sobre.company_id)
    .is("signed_at", null)
    .is("cancelled_at", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) return false;
  const { revocarSesiones } = await import("@/modules/firma-remota/sesion-servidor");
  const { registrarEventoFirmaSeguro } = await import("@/modules/firma-remota/eventos-servidor");
  await revocarSesiones(admin, sobre.company_id, sobre.id);
  await registrarEventoFirmaSeguro(admin, {
    companyId: sobre.company_id,
    sobreId: sobre.id,
    tipo: "anulado",
    actor: "empresa",
    actorUserId: session.user_id,
    datos: { motivo },
  });
  return true;
}

const anularSchema = z.object({
  sobre_id: z.string().uuid(),
  motivo: z.string().trim().min(3, "Escribe el motivo").max(300),
});

export async function anularFirmaRemotaAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeEnviar(session)) return { ok: false, error: "Sin permisos" };
    const parsed = parseOrFriendly(anularSchema, input, "Anular");
    const admin = createAdminClient() as Admin;
    const sobre = await cargarSobreGestionable(admin, session, parsed.sobre_id);
    if (!sobre) return { ok: false, error: "Envío no encontrado" };
    const ok = await anularSobre(admin, session, sobre, parsed.motivo);
    if (!ok) return { ok: false, error: "Ya estaba firmado o anulado." };
    revalidatePath(`/contratos/${sobre.contract_id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** «Copiar enlace» de un sobre pendiente (descifra el token; nunca se guarda en claro). */
export async function copiarEnlaceFirmaRemotaAction(
  input: unknown,
): Promise<{ ok: true; sign_url: string } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeEnviar(session)) return { ok: false, error: "Sin permisos" };
    const parsed = parseOrFriendly(idSchema, input, "Copiar enlace");
    const admin = createAdminClient() as Admin;
    const sobre = await cargarSobreGestionable(admin, session, parsed.sobre_id);
    if (!sobre) return { ok: false, error: "Envío no encontrado" };
    if (!estaPendiente(estadoEfectivo(sobre, new Date()))) return { ok: false, error: "El enlace ya no está activo." };
    if (!sobre.token_cifrado) return { ok: false, error: "Este enlace no se puede recuperar: usa «Reenviar»." };
    const { decryptSecret } = await import("@/modules/mailing/encryption");
    return { ok: true, sign_url: await urlFirma(decryptSecret(sobre.token_cifrado)) };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export interface EventoSobreVista {
  tipo: string;
  ocurrido_at: string;
  actor: string;
  detalle: string | null;
}

export interface SobreVista {
  id: string;
  codigo: string | null;
  estado: EstadoSobre;
  signer_email: string;
  signer_name: string | null;
  sent_at: string;
  expires_at: string;
  signed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  documento_final_sha256: string | null;
  documento_presentado_sha256: string | null;
  cadena_sha256: string | null;
  tiene_final: boolean;
  puede_gestionar: boolean;
  /** IP y ubicación exacta: solo admin y director (§7.5). */
  evidencias: {
    ip: string | null;
    zona_ip: string | null;
    geo: string;
    dispositivo: string | null;
  } | null;
  eventos: EventoSobreVista[];
}

/** Sobres del contrato para la tarjeta de la ficha (scope por rol). */
export async function listarSobresDeContrato(contractId: string): Promise<SobreVista[]> {
  try {
    const session = await requireSession();
    if (!session.company_id || !puedeEnviar(session)) return [];
    const admin = createAdminClient() as Admin;
    let q = admin
      .from("contract_remote_signatures")
      .select(
        "id, codigo, estado, signer_email, signer_name, sent_at, sent_by_user_id, expires_at, signed_at, cancelled_at, cancellation_reason, opened_at, documento_final_id, documento_final_sha256, documento_presentado_sha256, cadena_sha256, signer_ip, ip_ciudad, ip_pais, geo_estado, geo_lat, geo_lng, geo_precision_m, geo_motivo, dispositivo",
      )
      .eq("contract_id", contractId)
      .eq("company_id", session.company_id)
      .order("sent_at", { ascending: false })
      .limit(20);
    if (!veTodos(session)) q = q.eq("sent_by_user_id", session.user_id);
    const { data, error } = await q;
    if (error) return [];
    type Fila = {
      id: string;
      codigo: string | null;
      estado: string | null;
      signer_email: string;
      signer_name: string | null;
      sent_at: string;
      sent_by_user_id: string | null;
      expires_at: string;
      signed_at: string | null;
      cancelled_at: string | null;
      cancellation_reason: string | null;
      opened_at: string | null;
      documento_final_id: string | null;
      documento_final_sha256: string | null;
      documento_presentado_sha256: string | null;
      cadena_sha256: string | null;
      signer_ip: string | null;
      ip_ciudad: string | null;
      ip_pais: string | null;
      geo_estado: string | null;
      geo_lat: number | null;
      geo_lng: number | null;
      geo_precision_m: number | null;
      geo_motivo: string | null;
      dispositivo: { tipo?: string; sistema?: string; navegador?: string } | null;
    };
    const filas = (data ?? []) as Fila[];
    if (filas.length === 0) return [];
    const { data: evs } = await admin
      .from("firma_eventos")
      .select("sobre_id, tipo, ocurrido_at, actor, datos")
      .eq("company_id", session.company_id)
      .in(
        "sobre_id",
        filas.map((f) => f.id),
      )
      .order("id", { ascending: true })
      .limit(1000);
    const porSobre = new Map<string, EventoSobreVista[]>();
    for (const e of (evs ?? []) as Array<{ sobre_id: string; tipo: string; ocurrido_at: string; actor: string; datos: Record<string, unknown> | null }>) {
      const lista = porSobre.get(e.sobre_id) ?? [];
      const d = e.datos ?? {};
      let detalle: string | null = null;
      if (e.tipo === "anulado" && typeof d.motivo === "string") detalle = d.motivo;
      if ((e.tipo === "enlace_enviado" || e.tipo === "reenviado" || e.tipo === "recordatorio") && d.correo_ok === false) {
        detalle = "El correo no salió";
      }
      if (e.tipo === "copia_enviada_firmante" && d.ok === false) detalle = "La copia no salió";
      if (e.tipo === "copia_enviada_empresa" && d.sin_destinatario === true) detalle = "La empresa no tiene correo configurado";
      if (e.tipo === "ubicacion_no_disponible" && typeof d.motivo === "string") detalle = d.motivo;
      lista.push({ tipo: e.tipo, ocurrido_at: e.ocurrido_at, actor: e.actor, detalle });
      porSobre.set(e.sobre_id, lista);
    }
    const ahora = new Date();
    const verEvidencias = veTodos(session);
    return filas.map((f) => {
      const geo =
        f.geo_estado === "obtenida" && f.geo_lat != null && f.geo_lng != null
          ? `${Number(f.geo_lat).toFixed(5)}, ${Number(f.geo_lng).toFixed(5)} (±${f.geo_precision_m ?? "?"} m)`
          : f.geo_estado
            ? `No disponible: ${f.geo_motivo ?? f.geo_estado}`
            : "—";
      return {
        id: f.id,
        codigo: f.codigo,
        estado: estadoEfectivo(f, ahora),
        signer_email: f.signer_email,
        signer_name: f.signer_name,
        sent_at: f.sent_at,
        expires_at: f.expires_at,
        signed_at: f.signed_at,
        cancelled_at: f.cancelled_at,
        cancellation_reason: f.cancellation_reason,
        documento_final_sha256: f.documento_final_sha256,
        documento_presentado_sha256: f.documento_presentado_sha256,
        cadena_sha256: f.cadena_sha256,
        tiene_final: !!f.documento_final_id,
        puede_gestionar: veTodos(session) || f.sent_by_user_id === session.user_id,
        evidencias: f.signed_at
          ? verEvidencias
            ? {
                ip: f.signer_ip,
                zona_ip: [f.ip_ciudad, f.ip_pais].filter(Boolean).join(", ") || null,
                geo,
                dispositivo: f.dispositivo
                  ? [f.dispositivo.tipo, f.dispositivo.sistema, f.dispositivo.navegador].filter(Boolean).join(" · ")
                  : null,
              }
            : { ip: "Registrada", zona_ip: null, geo: f.geo_estado === "obtenida" ? "Registrada" : geo, dispositivo: "Registrado" }
          : null,
        eventos: porSobre.get(f.id) ?? [],
      };
    });
  } catch {
    return [];
  }
}
