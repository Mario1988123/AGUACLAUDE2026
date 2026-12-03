// =============================================================================
// reconcile.ts
// Helpers PUROS para reconstruir sales_records desde contracts firmados/activos.
// NO lleva "use server" — se usa desde:
//   - server action `backfillSalesRecordsAction` (botón "Recalcular ventas")
//   - cron diario (autoreconcilio para que no haga falta el botón)
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { insertarRegistrosVenta, resolverVendedorVenta } from "@/modules/sales/vendedor-venta";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { importesPorRegistroVenta } from "@/modules/sales/reparto-venta";

export interface ReconcileResult {
  contracts_scanned: number;
  contracts_with_missing_records: number;
  records_inserted: number;
  errors: string[];
}

interface Options {
  /** Si true: borra previos antes de reinsertar (modo "Recalcular ventas"). */
  force?: boolean;
  /** Si está, filtra el reconcile a solo estos contratos (resto se ignora). */
  onlyContractIds?: string[];
}

/**
 * Reconstruye `sales_records` para los contratos firmados/activos de una
 * empresa. Idempotente y ultra-defensivo.
 *
 *  - Modo NORMAL (cron): solo inserta para contratos SIN registros previos.
 *    No toca contratos que ya tienen sales_records (preserva ajustes
 *    manuales si los hubiera).
 *
 *  - Modo FORCE (botón "Recalcular ventas"): borra y reinserta TODO.
 *
 * El período (year/month) se calcula con `signed_at` del contrato — NO con
 * la fecha actual — para que los objetivos del mes correcto reciban la
 * venta aunque el reconcilio se ejecute más tarde.
 */
export async function reconcileSalesRecordsForCompany(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: SupabaseClient<any, any, any>,
  companyId: string,
  opts: Options = {},
): Promise<ReconcileResult> {
  const force = !!opts.force;
  const result: ReconcileResult = {
    contracts_scanned: 0,
    contracts_with_missing_records: 0,
    records_inserted: 0,
    errors: [],
  };

  // 1) Cargar contratos firmados/activos. Query defensiva (signed_at,
  // assigned_user_id y financier_payment_cents son columnas opcionales que
  // añadieron migraciones tardías — si el cache de PostgREST está sin
  // recargar reintentamos con un subset mínimo).
  const BASE_COLS =
    "id, customer_id, plan_type, total_cash_cents, monthly_cents, duration_months, created_at, status";
  const FULL_COLS = `${BASE_COLS}, assigned_user_id, signed_at, financier_payment_cents`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminAny = admin as any;
  async function loadContracts(cols: string) {
    let q = adminAny
      .from("contracts")
      .select(cols)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .in("status", ["signed", "active"]);
    if (opts.onlyContractIds && opts.onlyContractIds.length > 0) {
      q = q.in("id", opts.onlyContractIds);
    }
    return q;
  }
  let { data: contractsData, error: cErr } = await loadContracts(FULL_COLS);
  if (cErr && /column .* does not exist/i.test(cErr.message ?? "")) {
    const retry = await loadContracts(BASE_COLS);
    contractsData = retry.data;
    cErr = retry.error;
  }
  if (cErr) {
    result.errors.push(`load contracts: ${cErr.message}`);
    return result;
  }

  const contracts = (contractsData ?? []) as Array<{
    id: string;
    customer_id: string | null;
    plan_type: "cash" | "rental" | "renting";
    total_cash_cents: number | null;
    monthly_cents: number | null;
    duration_months: number | null;
    assigned_user_id?: string | null;
    signed_at?: string | null;
    financier_payment_cents?: number | null;
    created_at: string;
    status: string;
  }>;
  result.contracts_scanned = contracts.length;
  if (contracts.length === 0) return result;

  // 2) Saber qué contratos YA tienen sales_records (para no duplicar
  // trabajo en modo no-force).
  const contractIds = contracts.map((c) => c.id);
  const existingByContract = new Set<string>();
  if (!force && contractIds.length > 0) {
    // Por tramos de ids (URL) y paginado: con más de 1000 sales_records, la
    // lectura sin paginar se cortaba y el cron daba por «sin registros» a
    // contratos que sí los tenían (auditoría 2026-11-30).
    for (let k = 0; k < contractIds.length; k += 200) {
      const trozo = contractIds.slice(k, k + 200);
      const existing = await fetchAllRows<{ id: string; contract_id: string }>(
        (from, to) =>
          adminAny
            .from("sales_records")
            .select("id, contract_id")
            .in("contract_id", trozo)
            .order("id")
            .range(from, to),
        { label: "reconcile:sales_records" },
      );
      for (const r of existing) existingByContract.add(r.contract_id);
    }
  }

  // 3) Por contrato — calcular y reinsertar
  for (const cf of contracts) {
    if (!force && existingByContract.has(cf.id)) continue;
    try {
      // Confirmación por contrato justo antes de tocar nada: si la lectura en
      // bloque se quedó corta o otra llamada lo registró entretanto, no se
      // reasigna vendedor ni se duplica (también contratos sin líneas).
      if (!force) {
        const { data: ya, error: yaErr } = await adminAny
          .from("sales_records")
          .select("id")
          .eq("contract_id", cf.id)
          .limit(1);
        if (yaErr) throw yaErr;
        if (Array.isArray(ya) && ya.length > 0) continue;
      }
      result.contracts_with_missing_records += 1;
      // TMK origen
      let tmkUserId: string | null = null;
      if (cf.customer_id) {
        const { data: cust } = await adminAny
          .from("customers")
          .select("source_lead_id")
          .eq("id", cf.customer_id)
          .maybeSingle();
        const sourceLeadId = (cust as { source_lead_id: string | null } | null)
          ?.source_lead_id;
        if (sourceLeadId) {
          const { data: l } = await adminAny
            .from("leads")
            .select("origin_tmk_user_id")
            .eq("id", sourceLeadId)
            .maybeSingle();
          tmkUserId =
            (l as { origin_tmk_user_id: string | null } | null)
              ?.origin_tmk_user_id ?? null;
        }
      }

      // Importe total — depende del tipo de venta (decisión 2026-05-18):
      //   cash    → total_cash_cents (lo que paga el cliente al contado)
      //   renting → financier_payment_cents (lo que paga la financiera ya
      //             descontado el coeficiente de intereses). Fallback a
      //             cuota×meses si aún no hay financiera asignada.
      //   rental  → SOLO una cuota mensual (es indefinido / baja libre,
      //             nunca multiplicamos por duración).
      let totalCents = 0;
      if (cf.plan_type === "cash") {
        totalCents = cf.total_cash_cents ?? 0;
      } else if (cf.plan_type === "renting") {
        totalCents =
          cf.financier_payment_cents ??
          (cf.monthly_cents ?? 0) * (cf.duration_months ?? 0);
      } else {
        totalCents = cf.monthly_cents ?? 0;
      }

      // Items
      const { data: contractItems } = await adminAny
        .from("contract_items")
        .select("id, product_id, quantity")
        .eq("contract_id", cf.id);
      const items = (contractItems ?? []) as Array<{
        id: string;
        product_id: string;
        quantity: number;
      }>;

      // Periodo: usar signed_at; fallback created_at
      const refDate = new Date(cf.signed_at ?? cf.created_at);
      const periodYear = refDate.getFullYear();
      const periodMonth = refDate.getMonth() + 1;

      // Vendedor: comercial/admin, u Oficina; si no hay, el creador.
      const vendedor = await resolverVendedorVenta(adminAny, cf.id, companyId);
      const reparto = importesPorRegistroVenta(totalCents, cf.monthly_cents, items.length);
      const recordRows = (items.length > 0 ? items : [null]).map((it, idx) => ({
        company_id: companyId,
        contract_id: cf.id,
        contract_item_id: it?.id ?? null,
        sales_user_id: vendedor.sales_user_id,
        venta_oficina: vendedor.venta_oficina,
        tmk_user_id: tmkUserId,
        installer_user_id: null,
        plan_type: cf.plan_type,
        // M2: total y cuota repartidos entre las líneas (suma exacta).
        total_cents: reparto[idx]!.total_cents,
        monthly_cents: reparto[idx]!.monthly_cents,
        duration_months: cf.duration_months,
        period_year: periodYear,
        period_month: periodMonth,
        recorded_at: refDate.toISOString(),
      }));

      if (force) {
        await adminAny.from("sales_records").delete().eq("contract_id", cf.id);
      }

      const insErr = await insertarRegistrosVenta(adminAny, recordRows);
      if (insErr) {
        result.errors.push(`Contrato ${cf.id.slice(0, 8)}: ${insErr.message}`);
      } else {
        result.records_inserted += recordRows.length;
      }
    } catch (e) {
      result.errors.push(
        `Contrato ${cf.id.slice(0, 8)}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  return result;
}
