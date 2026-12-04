import "server-only";

/**
 * Valoración del servicio (B3/B4), lado servidor. Sin "use server": lo llaman
 * el cierre de instalación/mantenimiento (ya con sesión y permiso) y la
 * página pública, que solo entra con un token válido.
 */
import { randomBytes } from "crypto";
import { siteBaseUrl } from "@/shared/lib/site-url";
import { empresaEstaEnServicio } from "@/shared/lib/empresas/en-servicio";
import {
  DIAS_CADUCIDAD_VALORACION,
  DIAS_ENTRE_PETICIONES,
  normalizarDiasEntrePeticiones,
  normalizarUrlResenas,
  textoTrabajo,
  type TipoTrabajo,
} from "./logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const DIA_MS = 86_400_000;
/** 24 bytes en base64url = 32 caracteres (192 bits). */
export const TOKEN_VALORACION_RE = /^[A-Za-z0-9_-]{32}$/;

export function nuevoTokenValoracion(): string {
  return randomBytes(24).toString("base64url");
}

function tablaNoExiste(msg: string | undefined): boolean {
  return /valoraciones|does not exist|schema cache|Could not find/i.test(msg ?? "");
}

export interface ConfigValoracion {
  /** La migración está aplicada (existe la columna). */
  disponible: boolean;
  activa: boolean;
  google_resenas_url: string | null;
  /** Tope por cliente en días; 0 = una petición tras cada servicio. */
  dias_entre_peticiones: number;
}

export async function leerConfigValoracion(admin: Admin, companyId: string): Promise<ConfigValoracion> {
  try {
    const { data, error } = await admin
      .from("company_settings")
      .select("*")
      .eq("company_id", companyId)
      .maybeSingle();
    const nada = { disponible: false, activa: false, google_resenas_url: null, dias_entre_peticiones: DIAS_ENTRE_PETICIONES };
    if (error) return nada;
    const fila = (data ?? null) as Record<string, unknown> | null;
    if (!fila) {
      // Sin fila de ajustes: valen los valores por defecto de la migración.
      const r = await admin.from("company_settings").select("valoracion_activa").limit(1);
      return { disponible: !r.error, activa: !r.error, google_resenas_url: null, dias_entre_peticiones: DIAS_ENTRE_PETICIONES };
    }
    if (!("valoracion_activa" in fila)) return nada;
    return {
      disponible: true,
      activa: fila.valoracion_activa !== false,
      google_resenas_url: normalizarUrlResenas(fila.google_resenas_url),
      // Columna de la migración 20261204130000: sin ella, 0 (tras cada servicio).
      dias_entre_peticiones: normalizarDiasEntrePeticiones(fila.valoracion_dias_entre_peticiones),
    };
  } catch {
    return { disponible: false, activa: false, google_resenas_url: null, dias_entre_peticiones: DIAS_ENTRE_PETICIONES };
  }
}

function nombreCliente(c: {
  party_kind?: string | null;
  legal_name?: string | null;
  trade_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  if (c.party_kind === "company") return c.trade_name || c.legal_name || "";
  return `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim();
}

export type ResultadoPeticion =
  | "enviada"
  | "sin_correo"
  | "sin_consentimiento"
  | "fallida"
  | "ya_existe"
  | "reciente"
  | "desactivada"
  | "no_disponible"
  | "sin_cliente";

/**
 * Pide la valoración de un trabajo recién cerrado. Idempotente: una sola fila
 * por trabajo (índice único); un segundo cierre o un reintento no manda otro
 * correo. Nunca lanza: el cierre del trabajo no puede fallar por esto.
 */
export async function pedirValoracionTrasCierre(
  admin: Admin,
  p: { companyId: string; tipo: TipoTrabajo; trabajoId: string; customerId: string | null },
): Promise<ResultadoPeticion> {
  try {
    if (!p.customerId) return "sin_cliente";
    const cfg = await leerConfigValoracion(admin, p.companyId);
    if (!cfg.disponible) return "no_disponible";
    if (!cfg.activa) return "desactivada";
    if (!(await empresaEstaEnServicio(admin, p.companyId))) return "desactivada";

    // Mario 2026-12-04: una petición tras CADA servicio. Solo si la empresa
    // puso un tope (días > 0) se frena la segunda dentro de ese plazo.
    if (cfg.dias_entre_peticiones > 0) {
      const desde = new Date(Date.now() - cfg.dias_entre_peticiones * DIA_MS).toISOString();
      const { data: recientes, error: errRec } = await admin
        .from("valoraciones")
        .select("id")
        .eq("company_id", p.companyId)
        .eq("customer_id", p.customerId)
        .eq("envio_estado", "enviada")
        .gte("created_at", desde)
        .limit(1);
      if (errRec) return tablaNoExiste(errRec.message) ? "no_disponible" : "fallida";
      if ((recientes ?? []).length > 0) return "reciente";
    }

    const { data: cliente } = await admin
      .from("customers")
      .select("id, email, party_kind, legal_name, trade_name, first_name, last_name")
      .eq("id", p.customerId)
      .eq("company_id", p.companyId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!cliente) return "sin_cliente";
    const c = cliente as { email: string | null } & Parameters<typeof nombreCliente>[0];

    const token = nuevoTokenValoracion();
    const { data: fila, error: errIns } = await admin
      .from("valoraciones")
      .insert({
        company_id: p.companyId,
        customer_id: p.customerId,
        tipo_trabajo: p.tipo,
        trabajo_id: p.trabajoId,
        token,
        expires_at: new Date(Date.now() + DIAS_CADUCIDAD_VALORACION * DIA_MS).toISOString(),
      })
      .select("id")
      .single();
    if (errIns) {
      if ((errIns as { code?: string }).code === "23505") return "ya_existe";
      return tablaNoExiste(errIns.message) ? "no_disponible" : "fallida";
    }
    const id = (fila as { id: string }).id;
    const marcar = async (estado: string, error: string | null = null) => {
      await admin
        .from("valoraciones")
        .update({
          envio_estado: estado,
          envio_error: error ? error.slice(0, 300) : null,
          enviada_at: estado === "enviada" ? new Date().toISOString() : null,
        })
        .eq("id", id)
        .eq("company_id", p.companyId);
    };

    const email = (c.email ?? "").trim();
    if (!email || !email.includes("@")) {
      await marcar("sin_correo");
      return "sin_correo";
    }
    // Consentimiento de servicio: si revocó el tratamiento de datos, nada.
    const { data: dp } = await admin
      .from("customer_consents")
      .select("granted")
      .eq("customer_id", p.customerId)
      .eq("company_id", p.companyId)
      .eq("kind", "data_processing")
      .order("granted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (dp && (dp as { granted: boolean }).granted === false) {
      await marcar("sin_consentimiento");
      return "sin_consentimiento";
    }

    const { enviarCorreoAutomatico } = await import("@/modules/mailing/envio-automatico");
    const nombre = nombreCliente(c);
    const r = await enviarCorreoAutomatico({
      companyId: p.companyId,
      templateKey: "service_rating_request",
      toEmail: email,
      toName: nombre || undefined,
      customerId: p.customerId,
      variables: {
        trabajo: textoTrabajo(p.tipo),
        valorar_url: `${siteBaseUrl()}/valorar/${token}`,
      },
      triggerEvent: "service_rating",
      relatedType: "customer",
      relatedId: p.customerId,
    });
    await marcar(r.ok ? "enviada" : "fallida", r.ok ? null : (r.error ?? "Error al enviar"));
    return r.ok ? "enviada" : "fallida";
  } catch (e) {
    console.error("[valoraciones] pedir:", e);
    return "fallida";
  }
}

export interface VistaValoracion {
  id: string;
  company_id: string;
  customer_id: string;
  tipo_trabajo: TipoTrabajo;
  expires_at: string;
  respondida_at: string | null;
  nota: number | null;
  comentario: string | null;
  referidos_creados: number;
  empresa: string;
  empresa_logo: string | null;
  empresa_telefono: string | null;
  cliente_nombre: string;
  fecha_trabajo: string | null;
  google_resenas_url: string | null;
}

/** Lee la valoración por token para la página pública. null si no existe o el token no tiene forma. */
export async function leerValoracionPorToken(admin: Admin, token: string): Promise<VistaValoracion | null> {
  if (!TOKEN_VALORACION_RE.test(token)) return null;
  const { data, error } = await admin
    .from("valoraciones")
    .select("id, company_id, customer_id, tipo_trabajo, trabajo_id, expires_at, respondida_at, nota, comentario, referidos_creados")
    .eq("token", token)
    .maybeSingle();
  if (error || !data) return null;
  const v = data as {
    id: string;
    company_id: string;
    customer_id: string;
    tipo_trabajo: TipoTrabajo;
    trabajo_id: string;
    expires_at: string;
    respondida_at: string | null;
    nota: number | null;
    comentario: string | null;
    referidos_creados: number;
  };
  const tabla = v.tipo_trabajo === "installation" ? "installations" : "maintenance_jobs";
  const [{ data: emp }, { data: cli }, { data: trabajo }, cfg] = await Promise.all([
    admin.from("companies").select("name, logo_url").eq("id", v.company_id).maybeSingle(),
    admin
      .from("customers")
      .select("party_kind, legal_name, trade_name, first_name, last_name")
      .eq("id", v.customer_id)
      .eq("company_id", v.company_id)
      .maybeSingle(),
    admin.from(tabla).select("completed_at").eq("id", v.trabajo_id).eq("company_id", v.company_id).maybeSingle(),
    leerConfigValoracion(admin, v.company_id),
  ]);
  const { data: ajustes } = await admin
    .from("company_settings")
    .select("fiscal_legal_name, fiscal_logo_url, contact_phone")
    .eq("company_id", v.company_id)
    .maybeSingle();
  const e = (emp ?? {}) as { name?: string | null; logo_url?: string | null };
  const a = (ajustes ?? {}) as { fiscal_legal_name?: string | null; fiscal_logo_url?: string | null; contact_phone?: string | null };
  const nombre = cli ? nombreCliente(cli as Parameters<typeof nombreCliente>[0]) : "";
  return {
    id: v.id,
    company_id: v.company_id,
    customer_id: v.customer_id,
    tipo_trabajo: v.tipo_trabajo,
    expires_at: v.expires_at,
    respondida_at: v.respondida_at,
    nota: v.nota,
    comentario: v.comentario,
    referidos_creados: v.referidos_creados ?? 0,
    empresa: e.name || a.fiscal_legal_name || "Tu empresa de agua",
    empresa_logo: a.fiscal_logo_url || e.logo_url || null,
    empresa_telefono: a.contact_phone || null,
    // Solo el nombre de pila: la página es pública.
    cliente_nombre: (cli as { party_kind?: string } | null)?.party_kind === "company" ? nombre : nombre.split(" ")[0] ?? "",
    fecha_trabajo: (trabajo as { completed_at?: string | null } | null)?.completed_at ?? null,
    google_resenas_url: cfg.google_resenas_url,
  };
}

/** Valoraciones de un cliente (ficha). Fail-soft: [] si la tabla no existe. */
export async function valoracionesDeCliente(
  admin: Admin,
  companyId: string,
  customerId: string,
): Promise<
  Array<{
    id: string;
    tipo_trabajo: TipoTrabajo;
    trabajo_id: string;
    envio_estado: string;
    created_at: string;
    respondida_at: string | null;
    nota: number | null;
    comentario: string | null;
    referidos_creados: number;
    resena_pulsada_at: string | null;
  }>
> {
  try {
    const { data, error } = await admin
      .from("valoraciones")
      .select("id, tipo_trabajo, trabajo_id, envio_estado, created_at, respondida_at, nota, comentario, referidos_creados, resena_pulsada_at")
      .eq("company_id", companyId)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return [];
    return data ?? [];
  } catch {
    return [];
  }
}

/** Valoración de un trabajo concreto (ficha de la instalación o del mantenimiento). */
export async function valoracionDeTrabajo(
  admin: Admin,
  companyId: string,
  tipo: TipoTrabajo,
  trabajoId: string,
): Promise<{
  envio_estado: string;
  created_at: string;
  respondida_at: string | null;
  nota: number | null;
  comentario: string | null;
  referidos_creados: number;
} | null> {
  try {
    const { data, error } = await admin
      .from("valoraciones")
      .select("envio_estado, created_at, respondida_at, nota, comentario, referidos_creados")
      .eq("company_id", companyId)
      .eq("tipo_trabajo", tipo)
      .eq("trabajo_id", trabajoId)
      .maybeSingle();
    if (error) return null;
    return data ?? null;
  } catch {
    return null;
  }
}
