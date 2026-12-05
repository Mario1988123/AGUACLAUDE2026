import "server-only";

import { cookies, headers } from "next/headers";
import { ipDeCabeceras } from "@/modules/registro-sensible/logica";
import {
  COOKIE_SESION,
  SESION_MIN,
  generarValorSesion,
  hashSesion,
  hashToken,
  tokenConFormato,
} from "./nucleo";

/**
 * Sobre, sesión de firma y datos de la petición (IP, navegador, ciudad/país).
 * La IP, la hora y el company_id NUNCA vienen del navegador: la IP la ponen
 * las cabeceras de Vercel y el company_id sale del sobre encontrado por el
 * hash del token.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const COLUMNAS_SOBRE =
  "id, company_id, contract_id, codigo, estado, signer_email, signer_name, sent_at, sent_by_user_id, opened_at, signed_at, expires_at, cancelled_at, verificado_email_at, documento_presentado_id, documento_presentado_sha256, documento_final_id, documento_final_sha256, cadena_sha256, recordatorios_enviados, tipo, customer_id, datos_guardados_at, condiciones_snapshot";

export interface Sobre {
  id: string;
  company_id: string;
  /** null en el alta a distancia hasta que el cliente rellena sus datos. */
  contract_id: string | null;
  codigo: string | null;
  estado: string | null;
  signer_email: string;
  signer_name: string | null;
  sent_at: string;
  sent_by_user_id: string | null;
  opened_at: string | null;
  signed_at: string | null;
  expires_at: string;
  cancelled_at: string | null;
  verificado_email_at: string | null;
  documento_presentado_id: string | null;
  documento_presentado_sha256: string | null;
  documento_final_id: string | null;
  documento_final_sha256: string | null;
  cadena_sha256: string | null;
  recordatorios_enviados: number | null;
  /** «contrato» (fases 1–3) o «alta» (alta a distancia, fases 4–6). */
  tipo: string | null;
  customer_id: string | null;
  datos_guardados_at: string | null;
  /** Alta a distancia: lo que eligió el comercial (alquiler o prueba gratuita). */
  condiciones_snapshot?: unknown;
}

/** Busca el sobre por el hash del token. null ante cualquier cosa rara (respuesta genérica). */
export async function sobrePorToken(admin: Admin, token: unknown): Promise<Sobre | null> {
  if (!tokenConFormato(token)) return null;
  const { data, error } = await admin
    .from("contract_remote_signatures")
    .select(COLUMNAS_SOBRE)
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (error) {
    console.error("[firma-remota] sobrePorToken:", error.message);
    return null;
  }
  return (data as Sobre | null) ?? null;
}

export interface DatosPeticion {
  ip: string | null;
  userAgent: string | null;
  ciudad: string | null;
  pais: string | null;
}

export async function datosPeticion(): Promise<DatosPeticion> {
  try {
    const h = await headers();
    let ciudad = h.get("x-vercel-ip-city");
    try {
      ciudad = ciudad ? decodeURIComponent(ciudad) : null;
    } catch {
      /* deja el valor tal cual */
    }
    return {
      ip: ipDeCabeceras(h.get("x-forwarded-for"), h.get("x-real-ip")),
      userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
      ciudad: ciudad?.slice(0, 80) ?? null,
      pais: h.get("x-vercel-ip-country")?.slice(0, 8) ?? null,
    };
  } catch {
    return { ip: null, userAgent: null, ciudad: null, pais: null };
  }
}

/** Abre una sesión de firma (tras validar el código) y deja la cookie httpOnly. */
export async function abrirSesionFirma(admin: Admin, sobre: Sobre, pet: DatosPeticion): Promise<void> {
  const valor = generarValorSesion();
  const expira = new Date(Date.now() + SESION_MIN * 60_000);
  const { error } = await admin.from("firma_sesiones").insert({
    company_id: sobre.company_id,
    sobre_id: sobre.id,
    sesion_hash: hashSesion(valor),
    expira_at: expira.toISOString(),
    ip: pet.ip,
    user_agent: pet.userAgent,
  });
  if (error) throw new Error(error.message);
  const jar = await cookies();
  jar.set(COOKIE_SESION, valor, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESION_MIN * 60,
  });
}

/** ¿Trae el navegador una sesión válida PARA ESTE sobre? */
export async function sesionValida(admin: Admin, sobre: Sobre): Promise<boolean> {
  try {
    const jar = await cookies();
    const valor = jar.get(COOKIE_SESION)?.value;
    if (!valor || valor.length < 20 || valor.length > 200) return false;
    const { data, error } = await admin
      .from("firma_sesiones")
      .select("id")
      .eq("sesion_hash", hashSesion(valor))
      .eq("sobre_id", sobre.id)
      .eq("company_id", sobre.company_id)
      .is("revocada_at", null)
      .gt("expira_at", new Date().toISOString())
      .maybeSingle();
    if (error) return false;
    return !!data;
  } catch {
    return false;
  }
}

/** Revoca todas las sesiones vivas del sobre (reenviar o anular). */
export async function revocarSesiones(admin: Admin, companyId: string, sobreId: string): Promise<void> {
  const { error } = await admin
    .from("firma_sesiones")
    .update({ revocada_at: new Date().toISOString() })
    .eq("sobre_id", sobreId)
    .eq("company_id", companyId)
    .is("revocada_at", null);
  if (error) console.error("[firma-remota] revocar sesiones:", error.message);
}

/** Clave del HMAC de los códigos. Sin clave no se mandan códigos (falla cerrado). */
export function claveOtp(): string {
  const k = process.env.FIRMA_OTP_SECRETO || process.env.ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!k) throw new Error("Falta la clave del servidor para los códigos de firma");
  return k;
}
