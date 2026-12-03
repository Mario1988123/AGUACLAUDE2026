import "server-only";

import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { parteTecnicoDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { textosEntradaMant } from "./entradas";
import type { EntradaParte } from "./entradas-servidor";

/**
 * Entradas al parte de mantenimiento (fase 10), con las mismas llaves que
 * las de instalación (`entradas-servidor.ts`): mapa vacío si falta «Visión
 * apps = AS» o `extra.parte_tecnico === true`, y entonces Mi día y la ficha
 * pintan lo de siempre con el mismo HTML. FALLA CERRADO: ante cualquier
 * error, mapa vacío.
 */
export async function entradasMant(ids: string[]): Promise<Map<string, EntradaParte>> {
  const res = new Map<string, EntradaParte>();
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  if (unicos.length === 0) return res;
  try {
    const session = await requireSession();
    const companyId = session.company_id;
    if (!companyId) return res;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    if (!(await parteTecnicoDeEmpresa(admin, companyId))) return res;
    const { data, error } = await admin
      .from("maintenance_jobs")
      .select("id, status")
      .eq("company_id", companyId)
      .in("id", unicos);
    if (error) return res;
    for (const f of (data ?? []) as Array<{ id: string; status: string }>) {
      const textos = textosEntradaMant(f.status);
      if (textos) res.set(f.id, { href: `/asistente/mantenimiento/${f.id}`, ...textos });
    }
    return res;
  } catch (e) {
    console.error("[parte] entradas de mantenimiento:", e);
    return new Map();
  }
}
