import "server-only";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";

export interface VendedorOpcion {
  user_id: string;
  nombre: string;
  /** «Comercial» o «Admin». */
  rol: string;
}

/**
 * Quién puede figurar como vendedor de un contrato: comerciales (sales_rep)
 * y admins (company_admin) de la empresa, sin los perfiles desactivados.
 * La tercera opción, «Oficina», la añade el selector.
 *
 * Si falla una lectura LANZA (antes devolvía [] y el selector solo ofrecía
 * Oficina sin avisar); la ficha del contrato lo captura y muestra el aviso.
 */
export async function listarVendedores(): Promise<VendedorOpcion[]> {
  const session = await requireSession();
  if (!session.company_id) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: roles, error } = await admin
    .from("user_roles")
    .select("user_id, role_key")
    .eq("company_id", session.company_id)
    .in("role_key", ["sales_rep", "company_admin"])
    .is("revoked_at", null);
  if (error) throw new Error(`No se pudo leer el equipo: ${error.message}`);
  const rolPorUsuario = new Map<string, string>();
  for (const r of (roles ?? []) as Array<{ user_id: string; role_key: string }>) {
    // Si es las dos cosas, manda «Comercial».
    if (r.role_key === "sales_rep" || !rolPorUsuario.has(r.user_id)) {
      rolPorUsuario.set(r.user_id, r.role_key === "sales_rep" ? "Comercial" : "Admin");
    }
  }
  const ids = Array.from(rolPorUsuario.keys());
  if (ids.length === 0) return [];
  const { data: perfiles, error: perfilesErr } = await admin
    .from("user_profiles")
    .select("user_id, full_name, status")
    .eq("company_id", session.company_id)
    .in("user_id", ids);
  if (perfilesErr) throw new Error(`No se pudieron leer los perfiles: ${perfilesErr.message}`);
  return ((perfiles ?? []) as Array<{ user_id: string; full_name: string | null; status: string | null }>)
    .filter((p) => !p.status || p.status === "active" || p.status === "invited")
    .map((p) => ({
      user_id: p.user_id,
      nombre: p.full_name || "Sin nombre",
      rol: rolPorUsuario.get(p.user_id) ?? "",
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}
