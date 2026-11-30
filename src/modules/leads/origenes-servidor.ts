import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { esUuid } from "./origen-valor";

// Módulo de servidor normal (NO "use server"): recibe companyId, así que no
// puede quedar expuesto como acción llamable desde el navegador.

/**
 * Comprueba que un origen propio es de la empresa y está activo. Lo usan el
 * alta y la edición de lead antes de guardar origen_id.
 */
export async function comprobarOrigenPropio(
  companyId: string,
  origenId: string,
  { permitirInactivo = false }: { permitirInactivo?: boolean } = {},
): Promise<void> {
  if (!esUuid(origenId)) throw new Error("Origen no válido");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data, error } = await admin
    .from("lead_origenes")
    .select("id, activo")
    .eq("id", origenId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error(`No se pudo comprobar el origen: ${error.message}`);
  if (!data) throw new Error("Ese origen no existe en tu empresa");
  if (!data.activo && !permitirInactivo) throw new Error("Ese origen está desactivado");
}
