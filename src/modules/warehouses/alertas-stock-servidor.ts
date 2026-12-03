import "server-only";

// Sin "use server" (superauditoría 2026-12-03, I4): recalcula las alertas de
// stock de la empresa que se le pase, sin sesión. Solo lo llama el cron diario;
// el botón de la UI usa `recomputeStockAlertsAction` (alert-actions.ts).

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import type { StockAlert } from "./alert-actions";

export const KIND_SEVERITY: Record<StockAlert["kind"], StockAlert["severity"]> = {
  below_min: "critical",
  predictive_low: "warning",
  over_max: "info",
  no_rotation_90d: "info",
  no_lead_time_set: "info",
};

/**
 * Variante para cron / sistema. Recibe el companyId explícitamente y usa
 * admin client sin requerir sesión interactiva. Misma lógica que
 * recomputeStockAlertsAction.
 */
export async function recomputeStockAlertsForCompany(
  companyId: string,
): Promise<{ ok: boolean; total: number; error?: string }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    const { data: prodsRaw, error: prodErr } = await admin
      .from("products")
      .select(
        "id, name, stock_managed, stock_min, stock_max, lead_time_days",
      )
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .eq("stock_managed", true);
    if (prodErr) return { ok: false, total: 0, error: prodErr.message };
    type P = {
      id: string;
      name: string;
      stock_managed: boolean;
      stock_min: number;
      stock_max: number | null;
      lead_time_days: number | null;
    };
    const products = (prodsRaw ?? []) as P[];
    if (products.length === 0) {
      await admin
        .from("stock_alerts")
        .delete()
        .eq("company_id", companyId)
        .eq("status", "active");
      return { ok: true, total: 0 };
    }
    const productIds = products.map((p) => p.id);

    const { data: stocksRaw } = await admin
      .from("warehouse_stock")
      .select("product_id, quantity")
      .in("product_id", productIds);
    const totalByProduct = new Map<string, number>();
    for (const s of (stocksRaw ?? []) as Array<{ product_id: string; quantity: number }>) {
      totalByProduct.set(s.product_id, (totalByProduct.get(s.product_id) ?? 0) + s.quantity);
    }

    const since90 = new Date();
    since90.setDate(since90.getDate() - 90);
    const { data: outs90 } = await admin
      .from("stock_movements")
      .select("product_id, quantity, performed_at")
      .in("product_id", productIds)
      .in("movement_type", ["outbound_install", "outbound_trial", "outbound_maintenance"])
      .gte("performed_at", since90.toISOString());
    type M = { product_id: string; quantity: number; performed_at: string };
    const outsByProduct = new Map<string, M[]>();
    for (const m of (outs90 ?? []) as M[]) {
      if (!outsByProduct.has(m.product_id)) outsByProduct.set(m.product_id, []);
      outsByProduct.get(m.product_id)!.push(m);
    }

    // Primer movimiento (cualquier tipo) por producto, para no marcar
    // "sin rotación 90d" en stock recién creado: si la primera entrada
    // tiene < 90 días, el producto aún no ha tenido tiempo de moverse.
    const { data: firstMovs } = await admin
      .from("stock_movements")
      .select("product_id, performed_at")
      .in("product_id", productIds)
      .order("performed_at", { ascending: true });
    const firstMovementByProduct = new Map<string, string>();
    for (const m of (firstMovs ?? []) as Array<{
      product_id: string;
      performed_at: string;
    }>) {
      if (!firstMovementByProduct.has(m.product_id)) {
        firstMovementByProduct.set(m.product_id, m.performed_at);
      }
    }

    const now = new Date();
    const ly1 = new Date(now);
    ly1.setFullYear(ly1.getFullYear() - 1);
    ly1.setDate(1);
    ly1.setHours(0, 0, 0, 0);
    const ly1End = new Date(ly1);
    ly1End.setMonth(ly1End.getMonth() + 1);
    const lyFullStart = new Date(ly1);
    lyFullStart.setMonth(lyFullStart.getMonth() - 11);
    const { data: outsHistory } = await admin
      .from("stock_movements")
      .select("product_id, quantity, performed_at")
      .in("product_id", productIds)
      .in("movement_type", ["outbound_install", "outbound_trial", "outbound_maintenance"])
      .gte("performed_at", lyFullStart.toISOString())
      .lt("performed_at", ly1End.toISOString());
    const sameMonthLY = new Map<string, number>();
    const fullYearLY = new Map<string, number>();
    for (const m of (outsHistory ?? []) as M[]) {
      const dt = new Date(m.performed_at);
      fullYearLY.set(m.product_id, (fullYearLY.get(m.product_id) ?? 0) + m.quantity);
      if (dt >= ly1 && dt < ly1End) {
        sameMonthLY.set(m.product_id, (sameMonthLY.get(m.product_id) ?? 0) + m.quantity);
      }
    }

    await admin
      .from("stock_alerts")
      .delete()
      .eq("company_id", companyId)
      .eq("status", "active");

    type Insert = {
      company_id: string;
      product_id: string;
      warehouse_id: string | null;
      kind: StockAlert["kind"];
      severity: StockAlert["severity"];
      message: string;
      payload: Record<string, unknown>;
    };
    const newAlerts: Insert[] = [];

    for (const p of products) {
      const total = totalByProduct.get(p.id) ?? 0;
      const outs = outsByProduct.get(p.id) ?? [];
      const totalOut = outs.reduce((s, m) => s + m.quantity, 0);
      const dailyRate = totalOut / 90;
      let seasonFactor = 1;
      const sameLY = sameMonthLY.get(p.id) ?? 0;
      const fullLY = fullYearLY.get(p.id) ?? 0;
      if (fullLY > 0 && sameLY > 0) {
        seasonFactor = (sameLY * 12) / fullLY;
        if (!Number.isFinite(seasonFactor) || seasonFactor <= 0) seasonFactor = 1;
        seasonFactor = Math.max(0.5, Math.min(2.5, seasonFactor));
      }
      const adjustedRate = dailyRate * seasonFactor;

      if (p.stock_min != null && total <= p.stock_min) {
        newAlerts.push({
          company_id: companyId,
          product_id: p.id,
          warehouse_id: null,
          kind: "below_min",
          severity: KIND_SEVERITY.below_min,
          message: `Stock total (${total}) en o por debajo del mínimo (${p.stock_min}).`,
          payload: { total, stock_min: p.stock_min },
        });
      } else if (p.lead_time_days != null && adjustedRate > 0 && p.stock_min != null) {
        const daysToMin = Math.max(0, Math.floor((total - p.stock_min) / adjustedRate));
        if (daysToMin <= p.lead_time_days) {
          newAlerts.push({
            company_id: companyId,
            product_id: p.id,
            warehouse_id: null,
            kind: "predictive_low",
            severity: KIND_SEVERITY.predictive_low,
            message:
              `Al ritmo actual (${adjustedRate.toFixed(2)} ud/día` +
              (seasonFactor !== 1 ? ` · estacionalidad ×${seasonFactor.toFixed(2)}` : "") +
              `), llegarás al mínimo en ${daysToMin} día(s) pero el plazo de reposición es ${p.lead_time_days}.`,
            payload: {
              total,
              daily_rate: dailyRate,
              season_factor: seasonFactor,
              adjusted_rate: adjustedRate,
              lead_time_days: p.lead_time_days,
              days_to_min: daysToMin,
            },
          });
        }
      }
      if (p.stock_max != null && total > p.stock_max) {
        newAlerts.push({
          company_id: companyId,
          product_id: p.id,
          warehouse_id: null,
          kind: "over_max",
          severity: KIND_SEVERITY.over_max,
          message: `Stock total (${total}) supera el máximo informativo (${p.stock_max}).`,
          payload: { total, stock_max: p.stock_max },
        });
      }
      const firstMov = firstMovementByProduct.get(p.id);
      const stockedLongAgo = firstMov ? new Date(firstMov) <= since90 : false;
      if (total > 0 && outs.length === 0 && stockedLongAgo) {
        newAlerts.push({
          company_id: companyId,
          product_id: p.id,
          warehouse_id: null,
          kind: "no_rotation_90d",
          severity: KIND_SEVERITY.no_rotation_90d,
          message: `Sin salidas en 90 días pero hay ${total} ud en stock. Considera dar salida o devolver.`,
          payload: { total },
        });
      }
      if (p.lead_time_days == null && p.stock_managed) {
        newAlerts.push({
          company_id: companyId,
          product_id: p.id,
          warehouse_id: null,
          kind: "no_lead_time_set",
          severity: KIND_SEVERITY.no_lead_time_set,
          message: "Producto gestionado sin plazo de reposición. Configura lead_time_days para activar la alerta predictiva.",
          payload: {},
        });
      }
    }

    if (newAlerts.length > 0) {
      const { error: insErr } = await admin.from("stock_alerts").insert(newAlerts);
      if (insErr) return { ok: false, total: 0, error: insErr.message };
    }
    return { ok: true, total: newAlerts.length };
  } catch (e) {
    return { ok: false, total: 0, error: toActionError(e) };
  }
}
