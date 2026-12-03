import "server-only";

/**
 * Réplica en el servidor de la función SQL `app.can(módulo, acción)` (con
 * cualquier alcance), para las escrituras que se hacen con el cliente de
 * servicio en lugar de con el JWT del usuario.
 *
 * Superauditoría 2026-12-03 (I3): contratos, líneas, pagos y propuestas ya no
 * se escriben con la sesión del usuario (la RLS no podía limitar estados ni
 * importes). Antes, la política de INSERT de `contracts` y `proposals` era la
 * que exigía `app.can(..., 'create')`; ahora lo comprueba esta función antes
 * de escribir, con la misma regla:
 *   1. superadmin → sí;
 *   2. si el usuario tiene una excepción vigente (permission_overrides) para
 *      ese módulo y acción, manda la más reciente;
 *   3. si no, sí cuando alguno de sus roles activos en la empresa lo tiene.
 */

export interface SesionPermiso {
  user_id: string;
  company_id: string | null;
  is_superadmin: boolean;
}

/** Lo mínimo del cliente de Supabase que se usa (para poder probarlo). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export async function tienePermisoBd(
  admin: Db,
  sesion: SesionPermiso,
  modulo: string,
  accion: string,
): Promise<boolean> {
  if (sesion.is_superadmin) return true;
  if (!sesion.company_id) return false;

  const { data: permisos, error: e1 } = await admin
    .from("permissions_catalog")
    .select("id")
    .eq("module", modulo)
    .eq("action", accion);
  if (e1) throw new Error(`No se pudieron comprobar los permisos: ${e1.message}`);
  const idsPermiso = ((permisos ?? []) as Array<{ id: string }>).map((p) => p.id);
  if (idsPermiso.length === 0) return false;

  const ahora = new Date().toISOString();
  const { data: excepciones, error: e2 } = await admin
    .from("permission_overrides")
    .select("granted, expires_at, created_at")
    .eq("user_id", sesion.user_id)
    .eq("company_id", sesion.company_id)
    .in("permission_id", idsPermiso)
    .order("created_at", { ascending: false });
  if (e2) throw new Error(`No se pudieron comprobar los permisos: ${e2.message}`);
  const vigente = ((excepciones ?? []) as Array<{ granted: boolean; expires_at: string | null }>).find(
    (x) => x.expires_at == null || x.expires_at > ahora,
  );
  if (vigente) return vigente.granted === true;

  const { data: roles, error: e3 } = await admin
    .from("user_roles")
    .select("role_key")
    .eq("user_id", sesion.user_id)
    .eq("company_id", sesion.company_id)
    .is("revoked_at", null);
  if (e3) throw new Error(`No se pudieron comprobar los permisos: ${e3.message}`);
  const claves = ((roles ?? []) as Array<{ role_key: string | null }>)
    .map((r) => r.role_key)
    .filter((k): k is string => Boolean(k));
  if (claves.length === 0) return false;

  const { count, error: e4 } = await admin
    .from("role_permissions")
    .select("permission_id", { count: "exact", head: true })
    .in("role_key", claves)
    .in("permission_id", idsPermiso);
  if (e4) throw new Error(`No se pudieron comprobar los permisos: ${e4.message}`);
  return (count ?? 0) > 0;
}
