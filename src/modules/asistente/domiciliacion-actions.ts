"use server";

import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { createMandateRedirectFlowAction, syncCustomerMandatesAction } from "@/modules/gocardless/actions";
import { asistenteActivo } from "./ajustes-servidor";
import { TEXTO_SIN_GOCARDLESS, type EstadoMandato } from "./domiciliacion";
import { gocardlessActivo, leerEstadoDomiciliacion } from "./domiciliacion-servidor";

/** Página pública a la que vuelve el cliente tras firmar en GoCardless. */
const RUTA_GRACIAS = "/domiciliacion-firmada";

export type ResultadoMandato = { ok: true; mandato: EstadoMandato; aviso?: string } | { ok: false; error: string };

/**
 * Comprobaciones comunes: sesión, asistente y GoCardless activos, y que el
 * usuario ve al cliente con su RLS (las acciones de GoCardless solo miran
 * la empresa).
 */
async function comprobar(customerId: string): Promise<{ ok: true; companyId: string } | { ok: false; error: string }> {
  const session = await requireSession();
  if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
  const admin = createAdminClient();
  if (!(await asistenteActivo(admin, session.company_id))) {
    return { ok: false, error: "El asistente no está activo en tu empresa" };
  }
  if (!(await gocardlessActivo(admin, session.company_id))) return { ok: false, error: TEXTO_SIN_GOCARDLESS };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = (await createClient()) as any;
  const { data, error } = await db
    .from("customers")
    .select("id")
    .eq("id", customerId)
    .eq("company_id", session.company_id)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "No se encontró el cliente o no tienes acceso a él." };
  return { ok: true, companyId: session.company_id };
}

/**
 * Genera un enlace de firma de la autorización (redirect flow de
 * GoCardless) con la acción de siempre, `createMandateRedirectFlowAction`,
 * que lo guarda en `gocardless_redirect_flows`. Al terminar, GoCardless
 * manda al cliente a la página pública de «gracias». Generar otro deja el
 * anterior sin usar (el estado enseña el más reciente).
 */
export async function prepararMandatoGoCardlessAsistenteAction(e: { customerId: string }): Promise<ResultadoMandato> {
  try {
    const ok = await comprobar(e.customerId);
    if (!ok.ok) return ok;
    const r = await createMandateRedirectFlowAction({ customer_id: e.customerId, return_path: RUTA_GRACIAS });
    if (!r.ok) return { ok: false, error: r.error };
    const estado = await leerEstadoDomiciliacion(createAdminClient(), ok.companyId, e.customerId);
    return { ok: true, mandato: estado.mandato };
  } catch (err) {
    return { ok: false, error: toActionError(err, "prepararMandatoGoCardlessAsistente") };
  }
}

/**
 * «Comprobar firma»: recupera de GoCardless los mandatos firmados que no
 * volvieron por el callback (`syncCustomerMandatesAction`) y relee el estado.
 */
export async function comprobarFirmaMandatoAsistenteAction(e: { customerId: string }): Promise<ResultadoMandato> {
  try {
    const ok = await comprobar(e.customerId);
    if (!ok.ok) return ok;
    const sync = await syncCustomerMandatesAction(e.customerId);
    const estado = await leerEstadoDomiciliacion(createAdminClient(), ok.companyId, e.customerId);
    return sync.ok
      ? { ok: true, mandato: estado.mandato }
      : { ok: true, mandato: estado.mandato, aviso: `No se pudo consultar GoCardless: ${sync.error}` };
  } catch (err) {
    return { ok: false, error: toActionError(err, "comprobarFirmaMandatoAsistente") };
  }
}
