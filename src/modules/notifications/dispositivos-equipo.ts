import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  construirFilasEquipo,
  type FilaEquipoAvisos,
  type PerfilEquipo,
  type RolEquipo,
  type SuscripcionWeb,
  type TokenNativo,
} from "./dispositivos-equipo-logica";

/**
 * Lista del equipo con sus avisos push (C2, 2026-12-04). Cliente admin
 * porque push_device_tokens / push_subscriptions solo dejan leer lo propio
 * por RLS; por eso TODAS las consultas van filtradas por `companyId`, que
 * quien llama saca de la sesión. Solo admin de empresa y superadmin (lo
 * comprueba la página).
 */
export async function listarAvisosDelEquipo(companyId: string): Promise<FilaEquipoAvisos[]> {
  if (!companyId) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const [perfiles, roles, tokens, suscripciones] = await Promise.all([
    fetchAllRows<PerfilEquipo>(
      (from, to) =>
        admin
          .from("user_profiles")
          .select("user_id, full_name, status")
          .eq("company_id", companyId)
          .order("user_id")
          .range(from, to),
      { label: "avisos-equipo-perfiles" },
    ),
    fetchAllRows<RolEquipo>(
      (from, to) =>
        admin
          .from("user_roles")
          .select("id, user_id, role_key")
          .eq("company_id", companyId)
          .is("revoked_at", null)
          .order("id")
          .range(from, to),
      { label: "avisos-equipo-roles" },
    ),
    fetchAllRows<TokenNativo>(
      (from, to) =>
        admin
          .from("push_device_tokens")
          .select("id, user_id, platform, app_version, last_seen_at, created_at")
          .eq("company_id", companyId)
          .order("id")
          .range(from, to),
      { label: "avisos-equipo-tokens" },
    ),
    fetchAllRows<SuscripcionWeb>(
      (from, to) =>
        admin
          .from("push_subscriptions")
          .select("id, user_id, user_agent, last_used_at, created_at")
          .eq("company_id", companyId)
          .order("id")
          .range(from, to),
      { label: "avisos-equipo-web" },
    ),
  ]);

  // Solo dispositivos de personas que siguen en la empresa (un token con el
  // company_id de esta empresa de alguien que ya se fue no se enseña).
  const ids = new Set(perfiles.map((p) => p.user_id));
  return construirFilasEquipo({
    perfiles,
    roles,
    tokens: tokens.filter((t) => ids.has(t.user_id)),
    suscripciones: suscripciones.filter((s) => ids.has(s.user_id)),
  });
}
