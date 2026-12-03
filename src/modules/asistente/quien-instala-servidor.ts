import "server-only";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/**
 * ¿Hace trabajo de campo este usuario? (Superauditoría 2026-12-03, M3).
 * Sí si tiene alguna instalación asignada sin cerrar o una furgoneta
 * asignada. Solo decide si el menú táctil enseña «Mi día» y «Mi furgoneta».
 * Falla cerrado: ante un error, no.
 */
export async function usuarioInstala(admin: Admin, companyId: string, userId: string): Promise<boolean> {
  try {
    const [inst, furgo] = await Promise.all([
      admin
        .from("installations")
        .select("id")
        .eq("company_id", companyId)
        .eq("installer_user_id", userId)
        .not("status", "in", "(completed,cancelled)")
        .limit(1),
      admin
        .from("warehouses")
        .select("id")
        .eq("company_id", companyId)
        .eq("kind", "vehicle")
        .eq("assigned_user_id", userId)
        .eq("is_active", true)
        .is("deleted_at", null)
        .limit(1),
    ]);
    return (inst.data ?? []).length > 0 || (furgo.data ?? []).length > 0;
  } catch {
    return false;
  }
}
