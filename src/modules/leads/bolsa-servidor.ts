import "server-only";

/**
 * Datos de la bolsa de leads (A4) con el cliente admin y company_id a mano:
 * un comercial no ve por RLS los leads sin asignar, y aquí solo se leen
 * columnas que no dan el contacto (nombre, zona, origen, antigüedad). El
 * teléfono y el correo se ven en la ficha una vez asignado.
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { ESTADOS_LEAD_ABIERTO, ROLES_CON_LEADS } from "./inactividad-logica";
import { ORIGIN_LABEL } from "./schemas";
import { valorSelectOrigen } from "./origen-valor";
import type { LeadBolsa } from "./bolsa-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/** Roles que pueden recibir leads al repartir (mismos que bulk-actions). */
export const ROLES_DESTINO_BOLSA = [...ROLES_CON_LEADS, "company_admin"];

function nombreLead(l: {
  party_kind?: string | null;
  legal_name?: string | null;
  trade_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  if (l.party_kind === "company") return l.trade_name || l.legal_name || "Empresa sin nombre";
  return `${l.first_name ?? ""} ${l.last_name ?? ""}`.trim() || "Sin nombre";
}

export async function cargarLeadsBolsa(admin: Admin, companyId: string): Promise<LeadBolsa[]> {
  type Fila = {
    id: string;
    party_kind: string | null;
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
    origin: string;
    origen_id: string | null;
    created_at: string;
    status: string;
  };
  const filas = await fetchAllRows<Fila>(
    (from, to) =>
      admin
        .from("leads")
        .select("id, party_kind, legal_name, trade_name, first_name, last_name, origin, origen_id, created_at, status")
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .is("assigned_user_id", null)
        .in("status", ESTADOS_LEAD_ABIERTO as unknown as string[])
        .order("created_at", { ascending: true })
        .order("id")
        .range(from, to),
    { label: "leads/bolsa" },
  );
  if (filas.length === 0) return [];

  // Dirección: la principal del lead (o la primera que tenga).
  const dir = new Map<string, { cp: string | null; poblacion: string | null; provincia: string | null; principal: boolean }>();
  const ids = filas.map((f) => f.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin
      .from("addresses")
      .select("lead_id, postal_code, city, province, is_primary")
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .in("lead_id", ids.slice(i, i + 200));
    for (const a of (data ?? []) as Array<{
      lead_id: string;
      postal_code: string | null;
      city: string | null;
      province: string | null;
      is_primary: boolean | null;
    }>) {
      const previa = dir.get(a.lead_id);
      if (previa?.principal) continue;
      dir.set(a.lead_id, {
        cp: a.postal_code,
        poblacion: a.city,
        provincia: a.province,
        principal: !!a.is_primary,
      });
    }
  }

  const propios = new Map<string, string>();
  const idsPropios = Array.from(new Set(filas.map((f) => f.origen_id).filter((x): x is string => !!x)));
  if (idsPropios.length > 0) {
    const { data } = await admin
      .from("lead_origenes")
      .select("id, nombre")
      .eq("company_id", companyId)
      .in("id", idsPropios);
    for (const o of (data ?? []) as Array<{ id: string; nombre: string }>) propios.set(o.id, o.nombre);
  }

  return filas.map((f) => {
    const d = dir.get(f.id);
    return {
      id: f.id,
      nombre: nombreLead(f),
      origen: valorSelectOrigen(f.origin, f.origen_id),
      origen_nombre: f.origen_id
        ? (propios.get(f.origen_id) ?? "Origen propio")
        : (ORIGIN_LABEL[f.origin as keyof typeof ORIGIN_LABEL] ?? f.origin),
      created_at: f.created_at,
      status: f.status,
      codigo_postal: d?.cp ?? null,
      poblacion: d?.poblacion ?? null,
      provincia: d?.provincia ?? null,
    };
  });
}

/**
 * Comerciales a los que se puede repartir: activos, de la empresa y con rol
 * comercial (o admin). Si `limitarA` llega (director comercial), solo los de
 * su equipo.
 */
export async function comercialesDestino(
  admin: Admin,
  companyId: string,
  limitarA: string[] | null,
): Promise<Array<{ user_id: string; nombre: string }>> {
  const { data: roles } = await admin
    .from("user_roles")
    .select("user_id, role_key")
    .eq("company_id", companyId)
    .in("role_key", ROLES_DESTINO_BOLSA)
    .is("revoked_at", null);
  let ids = Array.from(new Set(((roles ?? []) as Array<{ user_id: string }>).map((r) => r.user_id)));
  if (limitarA) ids = ids.filter((u) => limitarA.includes(u));
  if (ids.length === 0) return [];
  const { data: perfiles } = await admin
    .from("user_profiles")
    .select("user_id, full_name, status")
    .eq("company_id", companyId)
    .in("user_id", ids);
  return ((perfiles ?? []) as Array<{ user_id: string; full_name: string | null; status: string | null }>)
    .filter((p) => p.status === "active")
    .map((p) => ({ user_id: p.user_id, nombre: p.full_name || "Sin nombre" }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/** ¿La empresa deja a los comerciales quedarse leads de la bolsa? false si la columna no existe. */
export async function autoservicioBolsaActivo(admin: Admin, companyId: string): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from("company_settings")
      .select("*")
      .eq("company_id", companyId)
      .maybeSingle();
    if (error || !data) return false;
    return (data as Record<string, unknown>).leads_bolsa_autoservicio === true;
  } catch {
    return false;
  }
}
