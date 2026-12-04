import "server-only";

/**
 * Carga de pruebas atascadas (A2) con admin client + company_id. Quien llama
 * ya ha comprobado `puedeLimpiarPruebas`. Incluye las anteriores al corte del
 * 26-11 a propósito: son justo las que hay que limpiar.
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { diasAtascada, motivoAtasco, type MotivoAtasco } from "./atascadas-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export interface PruebaAtascada {
  id: string;
  reference_code: string | null;
  status: string;
  motivo: MotivoAtasco;
  dias: number;
  cliente: string;
  cliente_href: string | null;
  comercial: string | null;
  instalador_id: string | null;
  scheduled_at: string | null;
  expires_at: string | null;
  created_at: string;
  productos: string[];
}

function nombreParte(p: Record<string, string | null> | undefined): string | null {
  if (!p) return null;
  if (p.party_kind === "company") return p.trade_name || p.legal_name || null;
  return `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || null;
}

export async function cargarPruebasAtascadas(admin: Admin, companyId: string, ahora = new Date()): Promise<PruebaAtascada[]> {
  type Fila = {
    id: string;
    reference_code: string | null;
    status: string;
    customer_id: string | null;
    lead_id: string | null;
    created_by: string | null;
    assigned_installer_user_id: string | null;
    scheduled_at: string | null;
    expires_at: string | null;
    decided_outcome: string | null;
    created_at: string;
  };
  const filas = await fetchAllRows<Fila>(
    (from, to) =>
      admin
        .from("free_trials")
        .select(
          "id, reference_code, status, customer_id, lead_id, created_by, assigned_installer_user_id, scheduled_at, expires_at, decided_outcome, created_at",
        )
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .in("status", ["draft", "scheduled", "installed", "expired"])
        .order("created_at", { ascending: true })
        .order("id")
        .range(from, to),
    { label: "pruebas/atascadas" },
  );
  const atascadas = filas
    .map((f) => ({ f, motivo: motivoAtasco(f, ahora) }))
    .filter((x): x is { f: Fila; motivo: MotivoAtasco } => x.motivo !== null);
  if (atascadas.length === 0) return [];

  const ids = atascadas.map((x) => x.f.id);
  const custIds = Array.from(new Set(atascadas.map((x) => x.f.customer_id).filter((v): v is string => !!v)));
  const leadIds = Array.from(new Set(atascadas.map((x) => x.f.lead_id).filter((v): v is string => !!v)));
  const userIds = Array.from(new Set(atascadas.map((x) => x.f.created_by).filter((v): v is string => !!v)));
  const cols = "id, party_kind, legal_name, trade_name, first_name, last_name";

  const [cust, leads, perfiles, items] = await Promise.all([
    custIds.length
      ? admin.from("customers").select(cols).eq("company_id", companyId).in("id", custIds)
      : Promise.resolve({ data: [] }),
    leadIds.length
      ? admin.from("leads").select(cols).eq("company_id", companyId).in("id", leadIds)
      : Promise.resolve({ data: [] }),
    userIds.length
      ? admin.from("user_profiles").select("user_id, full_name").eq("company_id", companyId).in("user_id", userIds)
      : Promise.resolve({ data: [] }),
    admin.from("free_trial_items").select("free_trial_id, product_name_snapshot, quantity").in("free_trial_id", ids),
  ]);
  const cMap = new Map(((cust.data ?? []) as Array<Record<string, string | null>>).map((c) => [c.id!, c]));
  const lMap = new Map(((leads.data ?? []) as Array<Record<string, string | null>>).map((c) => [c.id!, c]));
  const uMap = new Map(
    ((perfiles.data ?? []) as Array<{ user_id: string; full_name: string | null }>).map((u) => [u.user_id, u.full_name]),
  );
  const prod = new Map<string, string[]>();
  for (const it of (items.data ?? []) as Array<{ free_trial_id: string; product_name_snapshot: string; quantity: number }>) {
    const arr = prod.get(it.free_trial_id) ?? [];
    arr.push(`${it.product_name_snapshot}${it.quantity > 1 ? ` ×${it.quantity}` : ""}`);
    prod.set(it.free_trial_id, arr);
  }

  return atascadas
    .map(({ f, motivo }) => ({
      id: f.id,
      reference_code: f.reference_code,
      status: f.status,
      motivo,
      dias: diasAtascada(f, motivo, ahora),
      cliente:
        (f.customer_id ? nombreParte(cMap.get(f.customer_id)) : nombreParte(lMap.get(f.lead_id ?? ""))) ??
        (f.customer_id ? "Cliente" : "Lead"),
      cliente_href: f.customer_id ? `/clientes/${f.customer_id}` : f.lead_id ? `/leads/${f.lead_id}` : null,
      comercial: f.created_by ? (uMap.get(f.created_by) ?? null) : null,
      instalador_id: f.assigned_installer_user_id,
      scheduled_at: f.scheduled_at,
      expires_at: f.expires_at,
      created_at: f.created_at,
      productos: prod.get(f.id) ?? [],
    }))
    .sort((a, b) => b.dias - a.dias);
}

/** Recuento para el enlace de la cabecera de /pruebas-gratuitas. Fail-soft: 0. */
export async function contarPruebasAtascadas(admin: Admin, companyId: string): Promise<number> {
  try {
    return (await cargarPruebasAtascadas(admin, companyId)).length;
  } catch {
    return 0;
  }
}
