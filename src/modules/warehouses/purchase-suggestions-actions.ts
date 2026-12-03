"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { recomputeInternal } from "./sugerencias-compra-servidor";

export interface PurchaseSuggestionRow {
  id: string;
  product_id: string;
  product_name: string;
  suggested_qty: number;
  approved_qty: number | null;
  reason: string | null;
  status: "pending" | "approved" | "dismissed" | "ordered";
  created_at: string;
}

async function ensureAdminOrDirector() {
  const session = await requireSession();
  const ok =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("technical_director");
  if (!ok) throw new Error("Solo admin o director técnico");
  return session;
}

export async function listPendingPurchaseSuggestions(): Promise<
  PurchaseSuggestionRow[]
> {
  const session = await requireSession();
  if (!session.company_id) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data, error } = await admin
    .from("purchase_suggestions")
    .select(
      "id, product_id, suggested_qty, approved_qty, reason, status, created_at",
    )
    .eq("company_id", session.company_id)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return [];
  type R = Omit<PurchaseSuggestionRow, "product_name">;
  const rows = (data ?? []) as R[];
  if (rows.length === 0) return [];
  const ids = Array.from(new Set(rows.map((r) => r.product_id)));
  const { data: prods } = await admin
    .from("products")
    .select("id, name")
    .in("id", ids);
  const nameMap = new Map<string, string>();
  for (const p of (prods ?? []) as Array<{ id: string; name: string }>) {
    nameMap.set(p.id, p.name);
  }
  return rows.map((r) => ({
    ...r,
    product_name: nameMap.get(r.product_id) ?? "—",
  }));
}

/** Recalcula sugerencias en base a stock_min/max y stock actual.
 *  Acumula: si ya hay una pendiente para el mismo producto, suma cantidades. */
export async function recomputePurchaseSuggestionsAction(): Promise<{
  ok: boolean;
  created: number;
  error?: string;
}> {
  try {
    const session = await ensureAdminOrDirector();
    if (!session.company_id) return { ok: false, created: 0, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const out = await recomputeInternal(admin, session.company_id);
    revalidatePath("/almacenes/sugerencias");
    revalidatePath("/configuracion/almacenes");
    return { ok: true, created: out.created };
  } catch (e) {
    return {
      ok: false,
      created: 0,
      error: toActionError(e),
    };
  }
}

export async function approvePurchaseSuggestionAction(
  id: string,
  approvedQty: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await ensureAdminOrDirector();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (approvedQty <= 0)
      return { ok: false, error: "Cantidad debe ser > 0" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // SEGURIDAD: admin salta RLS → filtrar por company_id.
    const r = await admin
      .from("purchase_suggestions")
      .update({
        approved_qty: approvedQty,
        status: "approved",
        reviewed_by: session.user_id,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("company_id", session.company_id)
      .select("id");
    if (r.error) return { ok: false, error: r.error.message };
    if (!r.data?.length)
      return { ok: false, error: "Sugerencia no encontrada o no pertenece a tu empresa" };
    revalidatePath("/almacenes/sugerencias");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Error" };
  }
}

export async function dismissPurchaseSuggestionAction(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await ensureAdminOrDirector();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // SEGURIDAD: admin salta RLS → filtrar por company_id.
    const r = await admin
      .from("purchase_suggestions")
      .update({
        status: "dismissed",
        reviewed_by: session.user_id,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("company_id", session.company_id)
      .select("id");
    if (r.error) return { ok: false, error: r.error.message };
    if (!r.data?.length)
      return { ok: false, error: "Sugerencia no encontrada o no pertenece a tu empresa" };
    revalidatePath("/almacenes/sugerencias");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Error" };
  }
}
