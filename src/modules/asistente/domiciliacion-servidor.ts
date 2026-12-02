import "server-only";

import { DOMICILIACION_NO_DISPONIBLE, estadoMandatoGc, type EstadoDomiciliacion } from "./domiciliacion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/**
 * ¿La empresa tiene GoCardless activo? Con el cliente admin y solo la
 * columna `enabled`: el token de GoCardless nunca sale de aquí.
 */
export async function gocardlessActivo(admin: Db, companyId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("gocardless_settings")
    .select("enabled")
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean((data as { enabled: boolean } | null)?.enabled);
}

/**
 * Disponibilidad de la domiciliación y estado de la autorización del
 * cliente. Quien llama ya ha comprobado, con la RLS del usuario, que ve al
 * cliente; aquí se lee con admin filtrando por empresa y cliente.
 */
export async function leerEstadoDomiciliacion(admin: Db, companyId: string, customerId: string): Promise<EstadoDomiciliacion> {
  if (!(await gocardlessActivo(admin, companyId))) return DOMICILIACION_NO_DISPONIBLE;
  const [mandatos, flujos] = await Promise.all([
    admin
      .from("gocardless_mandates")
      .select("status, bank_name, iban_last4, created_at")
      .eq("company_id", companyId)
      .eq("customer_id", customerId),
    admin
      .from("gocardless_redirect_flows")
      .select("status, redirect_url, created_at")
      .eq("company_id", companyId)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (mandatos.error) throw new Error(mandatos.error.message);
  if (flujos.error) throw new Error(flujos.error.message);
  return { disponible: true, mandato: estadoMandatoGc(mandatos.data ?? [], flujos.data ?? []) };
}
