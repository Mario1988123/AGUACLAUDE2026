import "server-only";

/**
 * Señales de riesgo por cliente, leídas por conjuntos (una consulta paginada
 * por tabla, nunca una por cliente). Cliente admin: SIEMPRE filtrado por las
 * empresas que se pasan. Lo usan el cron `churn` y la lista de clientes en
 * riesgo (/clientes/riesgo).
 */
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { claveDiaMadrid, inicioDiaMadridUtc, sumarDiasClave } from "@/modules/scheduling/fechas-madrid";
import { ESTADOS_SIN_CERRAR } from "@/modules/maintenance/avisos-visitas";
import { cargarContratosConPermanencia, cargarImpagosEnMano } from "@/modules/contracts/avisos-contrato-servidor";
import { diasHastaFinPermanencia } from "@/modules/contracts/fin-permanencia";
import { DIAS_MANT_VENCIDO, senalesVacias, type SenalesRiesgo } from "./riesgo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const ESTADOS_INCIDENCIA_ABIERTA = [
  "open",
  "assigned",
  "in_progress",
  "waiting_parts",
  "waiting_customer",
];
const ESTADOS_RETIRADA_ABIERTA = ["unscheduled", "scheduled", "in_progress", "paused", "incident_pending"];

export interface SenalesDeCliente {
  company_id: string;
  senales: SenalesRiesgo;
}

/**
 * Señales de los clientes que tienen alguna. Los que no aparecen en el mapa no
 * tienen ninguna. LANZA si falla una lectura: una puntuación a medias diría
 * que un cliente ha salido del riesgo sin haberlo hecho.
 */
export async function cargarSenalesRiesgo(
  admin: Admin,
  empresas: string[],
  ahora: Date = new Date(),
): Promise<Map<string, SenalesDeCliente>> {
  const out = new Map<string, SenalesDeCliente>();
  if (empresas.length === 0) return out;
  const hoy = claveDiaMadrid(ahora);
  const corteMant = inicioDiaMadridUtc(sumarDiasClave(hoy, -DIAS_MANT_VENCIDO));

  const tomar = (customerId: string | null | undefined, companyId: string): SenalesRiesgo | null => {
    if (!customerId) return null;
    let s = out.get(customerId);
    if (!s) {
      s = { company_id: companyId, senales: senalesVacias() };
      out.set(customerId, s);
    }
    return s.senales;
  };
  const leer = async <T,>(etiqueta: string, construir: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>) => {
    let fallo: string | null = null;
    const filas = await fetchAllRows<T>(
      async (a, b) => {
        const r = await construir(a, b);
        if (r.error) fallo = r.error.message ?? "error";
        return r;
      },
      { label: etiqueta, maxRows: 200_000 },
    );
    if (fallo) throw new Error(`${etiqueta}: ${fallo}`);
    return filas;
  };

  const [mant, incidencias, retiradas, impagos, contratos, cuotasImpagadas] = await Promise.all([
    leer<{ customer_id: string | null; company_id: string }>("riesgo:mantenimientos", (a, b) =>
      admin
        .from("maintenance_jobs")
        .select("customer_id, company_id")
        .in("company_id", empresas)
        .in("status", ESTADOS_SIN_CERRAR)
        .lt("scheduled_at", corteMant)
        .order("id")
        .range(a, b),
    ),
    leer<{ customer_id: string | null; company_id: string; origin: string | null }>("riesgo:incidencias", (a, b) =>
      admin
        .from("incidents")
        .select("customer_id, company_id, origin")
        .in("company_id", empresas)
        .in("status", ESTADOS_INCIDENCIA_ABIERTA)
        .order("id")
        .range(a, b),
    ),
    leer<{ customer_id: string | null; company_id: string }>("riesgo:retiradas", (a, b) =>
      admin
        .from("installations")
        .select("customer_id, company_id")
        .in("company_id", empresas)
        .eq("kind", "uninstall")
        .in("status", ESTADOS_RETIRADA_ABIERTA)
        .is("free_trial_id", null)
        .is("deleted_at", null)
        .order("id")
        .range(a, b),
    ),
    cargarImpagosEnMano(admin, empresas, ahora),
    cargarContratosConPermanencia(admin, empresas),
    cargarCuotasImpagadasPorCliente(admin, empresas),
  ]);

  for (const m of mant) {
    const s = tomar(m.customer_id, m.company_id);
    if (s) s.mantVencidos++;
  }
  for (const i of incidencias) {
    const s = tomar(i.customer_id, i.company_id);
    if (!s) continue;
    if (i.origin === "customer_complaint") s.quejasAbiertas++;
    else s.incidenciasAbiertas++;
  }
  for (const r of retiradas) {
    const s = tomar(r.customer_id, r.company_id);
    if (s) s.retiradasPedidas++;
  }
  for (const i of impagos) {
    const s = tomar(i.customer_id, i.company_id);
    if (s) s.impagosEnMano++;
  }
  for (const c of cuotasImpagadas) {
    const s = tomar(c.customer_id, c.company_id);
    if (s) s.cuotasImpagadas = (s.cuotasImpagadas ?? 0) + 1;
  }
  for (const c of contratos) {
    const dias = diasHastaFinPermanencia(c, hoy);
    if (dias === null || dias < 0) continue;
    const s = tomar(c.customer_id, c.company_id);
    if (s && (s.diasFinPermanencia === null || dias < s.diasFinPermanencia)) s.diasFinPermanencia = dias;
  }
  return out;
}

/**
 * Cuotas marcadas como impagadas por la oficina y aún sin cobrar, con su
 * cliente (una fila por cuota). Sin la migración 20261204230000 no hay
 * columna: se devuelve vacío en vez de tumbar el cálculo del riesgo.
 */
export async function cargarCuotasImpagadasPorCliente(
  admin: Admin,
  empresas: string[],
): Promise<Array<{ customer_id: string | null; company_id: string }>> {
  if (empresas.length === 0) return [];
  let sinColumna = false;
  let fallo: string | null = null;
  const pagos = await fetchAllRows<{ contract_id: string; company_id: string }>(
    async (a, b) => {
      const r = await admin
        .from("contract_payments")
        .select("contract_id, company_id")
        .in("company_id", empresas)
        .not("impagada_at", "is", null)
        .in("status", ["rejected", "pending"])
        .order("id")
        .range(a, b);
      if (r.error) {
        if (/impagada_at/i.test(r.error.message ?? "")) sinColumna = true;
        else fallo = r.error.message ?? "error";
        return { data: [], error: null };
      }
      return r;
    },
    { label: "riesgo:cuotas-impagadas", maxRows: 200_000 },
  );
  if (fallo) throw new Error(`riesgo:cuotas-impagadas: ${fallo}`);
  if (sinColumna || pagos.length === 0) return [];
  const ids = Array.from(new Set(pagos.map((p) => p.contract_id)));
  const cliente = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await admin
      .from("contracts")
      .select("id, customer_id")
      .in("company_id", empresas)
      .in("id", ids.slice(i, i + 150));
    if (error) throw new Error(`riesgo:cuotas-impagadas-contratos: ${error.message}`);
    for (const c of (data ?? []) as Array<{ id: string; customer_id: string | null }>) cliente.set(c.id, c.customer_id);
  }
  return pagos.map((p) => ({ customer_id: cliente.get(p.contract_id) ?? null, company_id: p.company_id }));
}
