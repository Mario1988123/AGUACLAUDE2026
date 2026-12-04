import "server-only";

/**
 * Fin del renting → mantenimientos que se empiezan a cobrar (Mario
 * 2026-12-04). Lo lanza cada mañana el cron `invoice-reminders`. Cliente
 * admin SIEMPRE filtrado por empresa (solo empresas en servicio).
 *
 *  1. Rentings firmados con mantenimiento incluido (en el contrato o en
 *     alguna de sus líneas) y con fin calculable (fin-renting.ts).
 *  2. A sus equipos activos (por instalación o por línea del contrato) se
 *     les pone N = aniversarios antes del fin, origen «renting», si no tenían
 *     dato o el que tenían venía del renting. Desde ahí la regla
 *     «EMPEZAR A PAGAR» cobra las visitas posteriores al fin.
 *  3. Aviso a la oficina 60 días antes del fin, una sola vez por contrato.
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";
import { nombreDeCliente } from "@/modules/customers/riesgo";
import {
  KIND_FIN_RENTING,
  ROLES_AVISO_FIN_RENTING,
  diasHastaFinRenting,
  finRenting,
  nHastaFinRenting,
  nuevoNEquipo,
  tocaAvisoFinRenting,
  ultimoDiaRentingLegible,
  type ContratoRenting,
} from "./fin-renting";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

type ContratoFila = ContratoRenting & {
  id: string;
  company_id: string;
  customer_id: string | null;
  reference_code: string | null;
  maintenance_included: boolean | null;
};

function porTramos<T>(lista: T[], tam = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tam) out.push(lista.slice(i, i + tam));
  return out;
}

/** Rentings firmados con mantenimiento incluido y fin calculable. */
export async function cargarRentingsConMantIncluido(
  admin: Admin,
  empresas: string[],
): Promise<Array<ContratoFila & { fin: string }>> {
  if (empresas.length === 0) return [];
  const contratos = await fetchAllRows<ContratoFila>(
    (desde, hasta) =>
      admin
        .from("contracts")
        .select(
          "id, company_id, customer_id, reference_code, plan_type, status, signed_at, duration_months, financier_term_months, service_start_date, fecha_inicio_acordada, primera_cuota_mes_siguiente, maintenance_included",
        )
        .in("company_id", empresas)
        .eq("plan_type", "renting")
        .not("signed_at", "is", null)
        .is("deleted_at", null)
        .order("id")
        .range(desde, hasta),
    { label: "fin-renting:contratos" },
  );
  const conFin = contratos
    .map((c) => ({ ...c, fin: finRenting(c) }))
    .filter((c): c is ContratoFila & { fin: string } => !!c.fin);
  if (conFin.length === 0) return [];

  // Mantenimiento incluido en alguna línea (camino «por máquina»).
  const porLinea = new Set<string>();
  const sinMarca = conFin.filter((c) => !c.maintenance_included).map((c) => c.id);
  for (const tramo of porTramos(sinMarca)) {
    const { data, error } = await admin
      .from("contract_items")
      .select("contract_id")
      .in("contract_id", tramo)
      .eq("maintenance_included", true);
    if (error) throw new Error(`fin-renting:lineas: ${error.message}`);
    for (const r of (data ?? []) as Array<{ contract_id: string }>) porLinea.add(r.contract_id);
  }
  return conFin.filter((c) => c.maintenance_included || porLinea.has(c.id));
}

interface EquipoFila {
  id: string;
  company_id: string;
  installed_at: string | null;
  installation_id: string | null;
  contract_item_id: string | null;
  mant_incluidos_n: number | null;
  mant_incluido_origen: string | null;
  mant_incluido_contrato: boolean | null;
}

/** Equipos activos de cada contrato (por instalación o por línea). */
async function equiposDeContratos(
  admin: Admin,
  contratos: Array<{ id: string; company_id: string }>,
): Promise<Map<string, EquipoFila[]>> {
  const out = new Map<string, EquipoFila[]>();
  if (contratos.length === 0) return out;
  const empresas = Array.from(new Set(contratos.map((c) => c.company_id)));
  const ids = contratos.map((c) => c.id);
  const instAContrato = new Map<string, string>();
  const lineaAContrato = new Map<string, string>();
  for (const tramo of porTramos(ids)) {
    const { data: inst, error: e1 } = await admin
      .from("installations")
      .select("id, contract_id")
      .in("company_id", empresas)
      .in("contract_id", tramo);
    if (e1) throw new Error(`fin-renting:instalaciones: ${e1.message}`);
    for (const i of (inst ?? []) as Array<{ id: string; contract_id: string }>) instAContrato.set(i.id, i.contract_id);
    const { data: lin, error: e2 } = await admin.from("contract_items").select("id, contract_id").in("contract_id", tramo);
    if (e2) throw new Error(`fin-renting:lineas-equipo: ${e2.message}`);
    for (const l of (lin ?? []) as Array<{ id: string; contract_id: string }>) lineaAContrato.set(l.id, l.contract_id);
  }
  const COLS =
    "id, company_id, installed_at, installation_id, contract_item_id, mant_incluidos_n, mant_incluido_origen, mant_incluido_contrato";
  const vistos = new Set<string>();
  const anadir = (e: EquipoFila) => {
    if (vistos.has(e.id)) return;
    const k = (e.installation_id && instAContrato.get(e.installation_id)) || (e.contract_item_id && lineaAContrato.get(e.contract_item_id));
    if (!k) return;
    vistos.add(e.id);
    out.set(k, [...(out.get(k) ?? []), e]);
  };
  for (const [col, mapa] of [
    ["installation_id", instAContrato],
    ["contract_item_id", lineaAContrato],
  ] as const) {
    for (const tramo of porTramos(Array.from(mapa.keys()))) {
      const { data, error } = await admin
        .from("customer_equipment")
        .select(COLS)
        .in("company_id", empresas)
        .in(col, tramo)
        .eq("is_active", true);
      if (error) throw new Error(`fin-renting:equipos: ${error.message}`);
      for (const e of (data ?? []) as EquipoFila[]) anadir(e);
    }
  }
  return out;
}

export interface ResultadoFinRenting {
  contratos: number;
  equipos_actualizados: number;
  avisados: number;
  ya_avisados: number;
}

/** Engancha el fin del renting a «EMPEZAR A PAGAR» y avisa a la oficina. */
export async function aplicarFinRenting(admin: Admin, empresas: string[], ahora: Date = new Date()): Promise<ResultadoFinRenting> {
  const stats: ResultadoFinRenting = { contratos: 0, equipos_actualizados: 0, avisados: 0, ya_avisados: 0 };
  const contratos = await cargarRentingsConMantIncluido(admin, empresas);
  stats.contratos = contratos.length;
  if (contratos.length === 0) return stats;
  const hoy = claveDiaMadrid(ahora);

  // 1) N de los equipos.
  const equipos = await equiposDeContratos(admin, contratos);
  for (const c of contratos) {
    for (const e of equipos.get(c.id) ?? []) {
      const n = nuevoNEquipo(e, nHastaFinRenting(e.installed_at, c.fin));
      if (n == null) continue;
      let q = admin
        .from("customer_equipment")
        .update({ mant_incluidos_n: n, mant_incluido_origen: "renting", mant_incluido_actualizado_at: ahora.toISOString() })
        .eq("id", e.id)
        .eq("company_id", c.company_id);
      // Guarda: sigue como se leyó (no pisa un cambio a mano de la oficina).
      q = e.mant_incluidos_n == null ? q.is("mant_incluidos_n", null) : q.eq("mant_incluidos_n", e.mant_incluidos_n);
      const { data, error } = await q.select("id");
      if (error) throw new Error(`fin-renting:actualizar-equipo: ${error.message}`);
      stats.equipos_actualizados += ((data ?? []) as unknown[]).length;
    }
  }

  // 2) Aviso a la oficina, una vez por contrato.
  const tocan = contratos.filter((c) => tocaAvisoFinRenting(c, hoy));
  if (tocan.length === 0) return stats;
  const ya = new Set<string>();
  for (const tramo of porTramos(tocan.map((c) => c.id))) {
    const { data, error } = await admin
      .from("notifications")
      .select("subject_id")
      .eq("kind", KIND_FIN_RENTING)
      .in("company_id", empresas)
      .in("subject_id", tramo);
    if (error) throw new Error(`fin-renting:avisos-previos: ${error.message}`);
    for (const r of (data ?? []) as Array<{ subject_id: string }>) ya.add(r.subject_id);
  }
  const pendientes = tocan.filter((c) => !ya.has(c.id));
  stats.ya_avisados = tocan.length - pendientes.length;
  if (pendientes.length === 0) return stats;

  const clientes = new Map<string, Parameters<typeof nombreDeCliente>[0]>();
  const idsCli = Array.from(new Set(pendientes.map((c) => c.customer_id).filter((x): x is string => !!x)));
  for (const tramo of porTramos(idsCli)) {
    const { data } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .in("company_id", empresas)
      .in("id", tramo);
    for (const c of (data ?? []) as Array<{ id: string } & Parameters<typeof nombreDeCliente>[0]>) clientes.set(c.id, c);
  }
  const { notifyByRoles } = await import("@/modules/notifications/notifier");
  for (const c of pendientes) {
    const nombre = nombreDeCliente(c.customer_id ? clientes.get(c.customer_id) : undefined);
    const dias = diasHastaFinRenting(c, hoy) ?? 0;
    await notifyByRoles(c.company_id, ROLES_AVISO_FIN_RENTING, {
      kind: KIND_FIN_RENTING,
      category: "alert",
      severity: "info",
      title: `Fin de renting · ${nombre}`,
      body: `El renting${c.reference_code ? ` ${c.reference_code}` : ""} termina de pagarse el ${ultimoDiaRentingLegible(c.fin)} (${
        dias === 0 ? "hoy" : `en ${dias} ${dias === 1 ? "día" : "días"}`
      }). Tenía mantenimiento incluido: las visitas posteriores se cobran con el precio que corresponda (equipo, cliente, modelo o empresa).`,
      subject_type: "contract",
      subject_id: c.id,
      action_url: "/mantenimientos/empiezan-a-pagar",
    });
    stats.avisados++;
  }
  return stats;
}
