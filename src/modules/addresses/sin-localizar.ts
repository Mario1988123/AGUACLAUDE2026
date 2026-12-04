import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { nombreDeCliente } from "@/modules/customers/riesgo";
import { estadoDireccionSinLocalizar } from "./geocodificacion-logica";

/**
 * «Direcciones sin localizar» (A5, 2026-12-04): direcciones sin coordenadas de
 * la empresa, para que la oficina ponga la chincheta. Cliente admin con
 * filtro de empresa explícito; la página comprueba el rol (admin y directores).
 */

export const POR_PAGINA = 50;

export type FiltroSinLocalizar = "todas" | "no_encontradas" | "en_cola";

export interface FilaSinLocalizar {
  id: string;
  texto: string;
  titular: string;
  tipoTitular: "cliente" | "lead";
  href: string;
  estado: ReturnType<typeof estadoDireccionSinLocalizar>;
}

export function normalizarFiltroSinLocalizar(v: string | undefined): FiltroSinLocalizar {
  return v === "no_encontradas" || v === "en_cola" ? v : "todas";
}

export async function listarDireccionesSinLocalizar(
  companyId: string,
  filtro: FiltroSinLocalizar,
  pagina: number,
): Promise<{ filas: FilaSinLocalizar[]; total: number; noEncontradas: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const base = () =>
    admin
      .from("addresses")
      .select(
        "id, customer_id, lead_id, street_type, street, street_number, postal_code, city, province, geo_source, geo_intentado_at",
        { count: "exact" },
      )
      .eq("company_id", companyId)
      .is("latitude", null)
      .is("deleted_at", null);
  let q = base();
  if (filtro === "no_encontradas") q = q.eq("geo_source", "none").not("geo_intentado_at", "is", null);
  if (filtro === "en_cola") q = q.or("geo_source.is.null,geo_intentado_at.is.null");
  const ini = (pagina - 1) * POR_PAGINA;
  const [{ data, count, error }, cuentaNo] = await Promise.all([
    q.order("geo_source", { ascending: false, nullsFirst: false }).order("created_at", { ascending: true }).range(ini, ini + POR_PAGINA - 1),
    admin
      .from("addresses")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .is("latitude", null)
      .is("deleted_at", null)
      .eq("geo_source", "none")
      .not("geo_intentado_at", "is", null),
  ]);
  if (error) throw new Error(error.message);
  type Fila = {
    id: string;
    customer_id: string | null;
    lead_id: string | null;
    street_type: string | null;
    street: string | null;
    street_number: string | null;
    postal_code: string | null;
    city: string | null;
    province: string | null;
    geo_source: string | null;
    geo_intentado_at: string | null;
  };
  const filas = (data ?? []) as Fila[];
  const idsCli = [...new Set(filas.map((f) => f.customer_id).filter((v): v is string => !!v))];
  const idsLead = [...new Set(filas.map((f) => f.lead_id).filter((v): v is string => !!v))];
  const cols = "id, party_kind, legal_name, trade_name, first_name, last_name";
  const [clientes, leads] = await Promise.all([
    idsCli.length ? admin.from("customers").select(cols).eq("company_id", companyId).in("id", idsCli) : { data: [] },
    idsLead.length ? admin.from("leads").select(cols).eq("company_id", companyId).in("id", idsLead) : { data: [] },
  ]);
  const nombre = new Map<string, string>();
  for (const c of [...((clientes.data ?? []) as Array<{ id: string }>), ...((leads.data ?? []) as Array<{ id: string }>)]) {
    nombre.set(c.id, nombreDeCliente(c as Parameters<typeof nombreDeCliente>[0]));
  }
  return {
    total: count ?? filas.length,
    noEncontradas: cuentaNo.count ?? 0,
    filas: filas.map((f) => {
      const esCliente = !!f.customer_id;
      const titularId = (f.customer_id ?? f.lead_id)!;
      return {
        id: f.id,
        texto:
          [
            [f.street, f.street_number].filter(Boolean).join(" "),
            [f.postal_code, f.city].filter(Boolean).join(" "),
            f.province,
          ]
            .filter((x) => x && String(x).trim())
            .join(", ") || "Sin dirección",
        titular: nombre.get(titularId) ?? (esCliente ? "Cliente" : "Lead"),
        tipoTitular: esCliente ? "cliente" : "lead",
        href: `${esCliente ? "/clientes" : "/leads"}/${titularId}?editar_direccion=${f.id}`,
        estado: estadoDireccionSinLocalizar(f),
      };
    }),
  };
}
