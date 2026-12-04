"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { normalizarDiasEntrePeticiones, normalizarUrlResenas } from "./logica";
import { leerConfigValoracion, type ConfigValoracion } from "./servidor";

function esAdmin(s: { is_superadmin: boolean; roles: string[] }): boolean {
  return s.is_superadmin || s.roles.includes("company_admin");
}

export async function getConfigValoracion(): Promise<ConfigValoracion> {
  const session = await requireSession();
  if (!session.company_id || !esAdmin(session)) throw new Error("Solo admin");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return leerConfigValoracion(createAdminClient() as any, session.company_id);
}

/**
 * Guarda la configuración de valoraciones (B3): activar el envío, la URL de
 * reseñas de Google y el tope opcional por cliente (0 = tras cada servicio).
 * Solo admin de empresa; admin client con company_id.
 */
export async function guardarConfigValoracionAction(input: {
  activa: boolean;
  google_resenas_url: string;
  dias_entre_peticiones?: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id || !esAdmin(session)) return { ok: false, error: "Solo el admin de empresa" };
    const brutoUrl = String(input?.google_resenas_url ?? "").trim();
    const url = normalizarUrlResenas(brutoUrl);
    if (brutoUrl && !url) return { ok: false, error: "La dirección de reseñas debe empezar por https://" };
    const dias = normalizarDiasEntrePeticiones(input?.dias_entre_peticiones);
    const payload: Record<string, unknown> = {
      valoracion_activa: input?.activa === true,
      google_resenas_url: url,
      valoracion_dias_entre_peticiones: dias,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: existe } = await admin
      .from("company_settings")
      .select("company_id")
      .eq("company_id", session.company_id)
      .maybeSingle();
    const escribir = () =>
      existe
        ? admin.from("company_settings").update(payload).eq("company_id", session.company_id)
        : admin.from("company_settings").insert({ company_id: session.company_id, ...payload });
    let r = await escribir();
    // Migración 20261204130000 sin aplicar: sin tope (0) se guarda igual.
    if (r.error && /valoracion_dias_entre_peticiones/i.test(r.error.message ?? "")) {
      if (dias > 0) {
        return { ok: false, error: "Falta aplicar una actualización de la base de datos para poner un tope de días." };
      }
      delete payload.valoracion_dias_entre_peticiones;
      r = await escribir();
    }
    if (r.error) {
      if (/valoracion_activa|google_resenas_url|schema cache|Could not find/i.test(r.error.message ?? "")) {
        return { ok: false, error: "Falta aplicar una actualización de la base de datos para activar las valoraciones." };
      }
      return { ok: false, error: r.error.message };
    }
    revalidatePath("/configuracion/valoraciones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
