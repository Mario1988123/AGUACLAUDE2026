import "server-only";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { pruebaAsignadaATecnico } from "./permisos";

/**
 * D1 (2026-12-02): ¿puede el técnico puro abrir la ficha de esta prueba?
 * Solo si la tiene asignada (en la prueba o como instalador de alguna orden ligada:
 * instalación, reinstalación o retirada). Admin client + company_id: el guard corre antes que la RLS
 * de la página y no debe abrir pruebas de otra empresa.
 */
export async function tecnicoTienePrueba(
  companyId: string,
  userId: string,
  trialId: string,
): Promise<boolean> {
  try {
    return await consultar(companyId, userId, trialId);
  } catch (e) {
    // Si falla la consulta, cerrado (como antes de D1), nunca abierto.
    console.error("[tecnicoTienePrueba]", e);
    return false;
  }
}

async function consultar(companyId: string, userId: string, trialId: string): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const [pruebaRes, ordenesRes] = await Promise.all([
    admin
      .from("free_trials")
      .select("id, assigned_installer_user_id")
      .eq("id", trialId)
      .eq("company_id", companyId)
      .maybeSingle(),
    admin
      .from("installations")
      .select("installer_user_id")
      .eq("free_trial_id", trialId)
      .eq("company_id", companyId)
      .is("deleted_at", null),
  ]);
  const prueba = pruebaRes.data as { assigned_installer_user_id: string | null } | null;
  if (!prueba) return false;
  const ordenes = (ordenesRes.data ?? []) as Array<{ installer_user_id: string | null }>;
  return pruebaAsignadaATecnico(
    userId,
    prueba.assigned_installer_user_id,
    ordenes.map((o) => o.installer_user_id),
  );
}
