import "server-only";

import { MENSAJE_LEAD_BLOQUEADO } from "./bloqueo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/**
 * ¿Está bloqueado el lead? Falla en blando: si la columna aún no existe
 * (migración 20261205150000 sin aplicar) o la lectura falla, se trata como
 * NO bloqueado para no frenar el trabajo normal con los leads.
 */
export async function leadBloqueado(admin: Admin, companyId: string | null | undefined, leadId: string | null | undefined): Promise<boolean> {
  if (!companyId || !leadId) return false;
  try {
    const { data, error } = await admin
      .from("leads")
      .select("bloqueado_at")
      .eq("id", leadId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (error || !data) return false;
    return !!(data as { bloqueado_at: string | null }).bloqueado_at;
  } catch {
    return false;
  }
}

/** Lanza el error de siempre si el lead está bloqueado (para las acciones que trabajan un lead). */
export async function exigirLeadNoBloqueado(admin: Admin, companyId: string | null | undefined, leadId: string | null | undefined): Promise<void> {
  if (await leadBloqueado(admin, companyId, leadId)) throw new Error(MENSAJE_LEAD_BLOQUEADO);
}

/** Ids bloqueados de una lista (para pintar la etiqueta en el listado). Falla en blando. */
export async function idsLeadsBloqueados(admin: Admin, companyId: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (ids.length === 0) return out;
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await admin
        .from("leads")
        .select("id")
        .eq("company_id", companyId)
        .in("id", ids.slice(i, i + 200))
        .not("bloqueado_at", "is", null);
      if (error) return out;
      for (const r of (data ?? []) as Array<{ id: string }>) out.add(r.id);
    }
  } catch {
    /* sin etiqueta */
  }
  return out;
}
