import "server-only";

// Sin "use server" (superauditoría 2026-12-03, I4): recalcula las sugerencias
// de compra de la empresa que se le pase, sin sesión. Lo llaman el cron de
// sugerencias y `recomputePurchaseSuggestionsAction`, que comprueba el rol.

import { createAdminClient } from "@/shared/lib/supabase/admin";

/** Helper para el cron (sin requireSession). */
export async function recomputeSuggestionsForCompany(
  companyId: string,
): Promise<{ created: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  return recomputeInternal(admin, companyId);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function recomputeInternal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
): Promise<{ created: number }> {
  const { data: prods } = await admin
    .from("products")
    .select("id, name, stock_min, stock_max, lead_time_days")
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .eq("stock_managed", true);
  type P = {
    id: string;
    name: string;
    stock_min: number;
    stock_max: number | null;
    lead_time_days: number | null;
  };
  const products = (prods ?? []) as P[];
  if (products.length === 0) return { created: 0 };
  const { data: stocks } = await admin
    .from("warehouse_stock")
    .select("product_id, quantity")
    .in("product_id", products.map((p) => p.id));
  const totalByProduct = new Map<string, number>();
  for (const s of ((stocks ?? []) as Array<{
    product_id: string;
    quantity: number;
  }>)) {
    totalByProduct.set(
      s.product_id,
      (totalByProduct.get(s.product_id) ?? 0) + Number(s.quantity),
    );
  }
  let created = 0;
  for (const p of products) {
    const total = totalByProduct.get(p.id) ?? 0;
    if (total >= p.stock_min) continue;
    const target = p.stock_max ?? p.stock_min * 2;
    const needed = Math.max(1, Math.ceil(target - total));
    const { data: existing } = await admin
      .from("purchase_suggestions")
      .select("id, suggested_qty")
      .eq("company_id", companyId)
      .eq("product_id", p.id)
      .eq("status", "pending")
      .maybeSingle();
    if (existing) {
      const e = existing as { id: string; suggested_qty: number };
      const newQty = Math.max(Number(e.suggested_qty), needed);
      if (newQty !== Number(e.suggested_qty)) {
        await admin
          .from("purchase_suggestions")
          .update({ suggested_qty: newQty })
          .eq("id", e.id);
      }
    } else {
      const r = await admin.from("purchase_suggestions").insert({
        company_id: companyId,
        product_id: p.id,
        suggested_qty: needed,
        reason: `Stock ${total} < mínimo ${p.stock_min}. Sugerido hasta ${target}.`,
      });
      if (!r.error) created++;
    }
  }
  return { created };
}
