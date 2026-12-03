"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { reservarStockContrato } from "./reserva-contrato-nucleo";

export interface StockReservation {
  id: string;
  warehouse_id: string;
  warehouse_name: string;
  product_id: string;
  product_name: string;
  contract_id: string;
  contract_reference: string | null;
  customer_name: string | null;
  quantity: number;
  status: "active" | "fulfilled" | "cancelled";
  reserved_at: string;
  fulfilled_at: string | null;
  cancelled_at: string | null;
}

/**
 * Crea reservas de stock para todos los items de un contrato. Idempotente:
 * si ya existen reservas activas para ese contrato, no duplica.
 *
 * Si el contrato no se ha enlazado todavía a `contracts.items` o equivalente,
 * fail-soft: registra log y retorna { ok: false } sin lanzar para no romper
 * la firma del contrato.
 */
export async function reserveStockForContractAction(
  contractId: string,
): Promise<{ ok: boolean; reserved: number; error?: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, reserved: 0, error: "Sin empresa" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // SEGURIDAD: contractId viene del navegador; el núcleo comprueba que el
    // contrato es de MI empresa antes de reservar (el admin salta RLS).
    // Núcleo compartido con la firma a distancia (auditoría 2026-12-03, M9).
    const r = await reservarStockContrato(admin, {
      companyId: session.company_id,
      contractId,
      actorUserId: session.user_id,
    });
    if (r.warehouseId) {
      revalidatePath(`/almacenes/${r.warehouseId}`);
      revalidatePath("/almacenes");
    }
    return { ok: r.ok, reserved: r.reserved, ...(r.error ? { error: r.error } : {}) };
  } catch (e) {
    console.error("[reserveStockForContract] exception", e);
    return {
      ok: false,
      reserved: 0,
      error: toActionError(e),
    };
  }
}

/**
 * Cancela todas las reservas activas de un contrato (cuando se cancela
 * el contrato, etc).
 */
export async function cancelReservationsForContractAction(
  contractId: string,
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  await admin
    .from("stock_reservations")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
    .eq("contract_id", contractId)
    .eq("company_id", session.company_id)
    .eq("status", "active");
}

/**
 * Marca como cumplidas las reservas de un contrato (típicamente al
 * completar la instalación).
 */
export async function fulfillReservationsForContractAction(
  contractId: string,
): Promise<void> {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  // SEGURIDAD: admin salta RLS → filtrar por company_id.
  await admin
    .from("stock_reservations")
    .update({ status: "fulfilled", fulfilled_at: new Date().toISOString() })
    .eq("contract_id", contractId)
    .eq("company_id", session.company_id)
    .eq("status", "active");
}

/**
 * Lista reservas (por defecto solo activas) con info del contrato y producto.
 */
export async function listReservations(filter?: {
  warehouse_id?: string;
  status?: "active" | "fulfilled" | "cancelled";
}): Promise<StockReservation[]> {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  let q = supabase
    .from("stock_reservations")
    .select(
      "id, warehouse_id, product_id, contract_id, quantity, status, reserved_at, fulfilled_at, cancelled_at",
    )
    .order("reserved_at", { ascending: false });
  if (filter?.warehouse_id) q = q.eq("warehouse_id", filter.warehouse_id);
  q = q.eq("status", filter?.status ?? "active");
  const { data: rows } = await q;
  type R = {
    id: string;
    warehouse_id: string;
    product_id: string;
    contract_id: string;
    quantity: number;
    status: "active" | "fulfilled" | "cancelled";
    reserved_at: string;
    fulfilled_at: string | null;
    cancelled_at: string | null;
  };
  const list = (rows ?? []) as R[];
  if (list.length === 0) return [];

  const productIds = Array.from(new Set(list.map((r) => r.product_id)));
  const warehouseIds = Array.from(new Set(list.map((r) => r.warehouse_id)));
  const contractIds = Array.from(new Set(list.map((r) => r.contract_id)));

  const [pRes, wRes, cRes] = await Promise.all([
    supabase.from("products").select("id, name").in("id", productIds),
    supabase.from("warehouses").select("id, name").in("id", warehouseIds),
    supabase
      .from("contracts")
      .select("id, reference_code, customer_snapshot")
      .in("id", contractIds),
  ]);
  const pMap = new Map(
    ((pRes.data ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]),
  );
  const wMap = new Map(
    ((wRes.data ?? []) as Array<{ id: string; name: string }>).map((w) => [w.id, w.name]),
  );
  type CT = {
    id: string;
    reference_code: string | null;
    customer_snapshot: Record<string, unknown> | null;
  };
  const cMap = new Map(((cRes.data ?? []) as CT[]).map((c) => [c.id, c]));

  function customerNameFromSnapshot(snap: Record<string, unknown> | null | undefined): string | null {
    if (!snap) return null;
    const s = snap as {
      legal_name?: string | null;
      trade_name?: string | null;
      first_name?: string | null;
      last_name?: string | null;
    };
    return (
      s.trade_name ||
      s.legal_name ||
      `${s.first_name ?? ""} ${s.last_name ?? ""}`.trim() ||
      null
    );
  }

  return list.map((r) => {
    const c = cMap.get(r.contract_id);
    return {
      ...r,
      warehouse_name: wMap.get(r.warehouse_id) ?? "?",
      product_name: pMap.get(r.product_id) ?? "?",
      contract_reference: c?.reference_code ?? null,
      customer_name: customerNameFromSnapshot(c?.customer_snapshot),
    };
  });
}

/**
 * Cantidad reservada activa por (warehouse, product). Para mostrar
 * "disponible vs reservado" en /almacenes/[id].
 */
export async function getReservedByWarehouse(
  warehouseId: string,
): Promise<Map<string, number>> {
  await requireSession();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;
  let rows: Array<{ product_id: string; quantity: number }> = [];
  try {
    const { data } = await supabase
      .from("stock_reservations")
      .select("product_id, quantity")
      .eq("warehouse_id", warehouseId)
      .eq("status", "active");
    rows = (data ?? []) as typeof rows;
  } catch {
    return new Map();
  }
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.product_id, (m.get(r.product_id) ?? 0) + r.quantity);
  return m;
}
