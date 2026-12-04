import "server-only";

/**
 * Lista «Clientes en riesgo» (/clientes/riesgo). Calcula las señales EN VIVO
 * para la empresa de la sesión (motivos al día, no los de anoche) con el
 * cliente admin, SIEMPRE filtrado por esa empresa.
 */
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { cargarSenalesRiesgo } from "./riesgo-servidor";
import { UMBRAL_RIESGO, evaluarRiesgo, nombreDeCliente, type NivelRiesgo } from "./riesgo";

export interface FilaClienteRiesgo {
  id: string;
  nombre: string;
  telefono: string | null;
  comercial_id: string | null;
  comercial_nombre: string | null;
  puntos: number;
  nivel: NivelRiesgo;
  motivos: string[];
}

export interface ListaRiesgo {
  filas: FilaClienteRiesgo[];
  comerciales: Array<{ user_id: string; nombre: string }>;
}

/**
 * @param soloDe  user_id del comercial (solo sus clientes), "sin" (clientes
 *                sin comercial) o null (todos).
 */
export async function listarClientesEnRiesgo(companyId: string, soloDe: string | null): Promise<ListaRiesgo> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const senales = await cargarSenalesRiesgo(admin, [companyId]);
  const evaluados = new Map<string, ReturnType<typeof evaluarRiesgo>>();
  for (const [id, s] of senales) {
    if (s.company_id !== companyId) continue;
    const ev = evaluarRiesgo(s.senales);
    if (ev.puntos >= UMBRAL_RIESGO) evaluados.set(id, ev);
  }
  const ids = Array.from(evaluados.keys());

  type Cli = {
    id: string;
    party_kind: string | null;
    legal_name: string | null;
    trade_name: string | null;
    first_name: string | null;
    last_name: string | null;
    phone_primary: string | null;
    assigned_user_id: string | null;
  };
  const clientes: Cli[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name, phone_primary, assigned_user_id")
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .in("id", ids.slice(i, i + 150));
    if (error) throw new Error(error.message);
    clientes.push(...((data ?? []) as Cli[]));
  }

  const duenos = Array.from(new Set(clientes.map((c) => c.assigned_user_id).filter((x): x is string => !!x)));
  const nombres = new Map<string, string>();
  if (duenos.length > 0) {
    const { data } = await admin
      .from("user_profiles")
      .select("user_id, full_name, display_name")
      .eq("company_id", companyId)
      .in("user_id", duenos);
    for (const u of (data ?? []) as Array<{ user_id: string; full_name: string | null; display_name: string | null }>) {
      nombres.set(u.user_id, u.display_name || u.full_name || "Sin nombre");
    }
  }

  const todas: FilaClienteRiesgo[] = clientes.map((c) => {
    const ev = evaluados.get(c.id)!;
    return {
      id: c.id,
      nombre: nombreDeCliente(c),
      telefono: c.phone_primary,
      comercial_id: c.assigned_user_id,
      comercial_nombre: c.assigned_user_id ? (nombres.get(c.assigned_user_id) ?? "Sin nombre") : null,
      puntos: ev.puntos,
      nivel: ev.nivel,
      motivos: ev.motivos,
    };
  });
  const comerciales = Array.from(nombres.entries())
    .map(([user_id, nombre]) => ({ user_id, nombre }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  const filas = todas
    .filter((f) => (soloDe === null ? true : soloDe === "sin" ? !f.comercial_id : f.comercial_id === soloDe))
    .sort((a, b) => b.puntos - a.puntos || a.nombre.localeCompare(b.nombre, "es"));
  return { filas, comerciales };
}
