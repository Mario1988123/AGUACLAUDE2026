import "server-only";

/**
 * Núcleo de la reserva de stock de un contrato (auditoría 2026-12-03, tanda 2
 * M9). Lo usan la acción clásica `reserveStockForContractAction` (con sesión)
 * y `runPostSignSideEffects` (firma a distancia, SIN sesión), para que las dos
 * firmas reserven igual.
 *
 * No exige sesión: quien llama debe haber comprobado ya la empresa
 * (`companyId`) por su cuenta. Usa el cliente admin que le pasan, así que
 * TODAS las consultas filtran por `company_id`.
 *
 * Idempotente: si el contrato ya tiene reservas activas, no reserva otra vez
 * (reintentos de la firma remota, doble clic, etc.).
 */

export interface ResultadoReserva {
  ok: boolean;
  reserved: number;
  error?: string;
  /** Almacén donde se reservó (para revalidar rutas). */
  warehouseId?: string;
}

/**
 * Almacén «principal» de la empresa: kind='main'; si no hay, el primero que
 * no sea furgoneta; si solo hay furgonetas, la primera.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function almacenPrincipal(admin: any, companyId: string): Promise<string | null> {
  const { data: mains } = await admin
    .from("warehouses")
    .select("id, kind")
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .order("kind"); // 'main' viene antes alfabéticamente
  const list = (mains ?? []) as Array<{ id: string; kind: string }>;
  if (list.length === 0) return null;
  const main = list.find((w) => w.kind === "main");
  if (main) return main.id;
  const fixed = list.find((w) => w.kind !== "vehicle");
  if (fixed) return fixed.id;
  return list[0]?.id ?? null;
}

export async function reservarStockContrato(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  opts: { companyId: string; contractId: string; actorUserId: string | null },
): Promise<ResultadoReserva> {
  const { companyId, contractId, actorUserId } = opts;

  // El contrato tiene que ser de esta empresa (el admin salta RLS).
  const { data: contractRow } = await admin
    .from("contracts")
    .select("id")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (!contractRow) {
    return { ok: false, reserved: 0, error: "Contrato no encontrado" };
  }

  // Si ya hay reservas activas para este contrato, no duplicamos.
  const { data: existing } = await admin
    .from("stock_reservations")
    .select("id")
    .eq("contract_id", contractId)
    .eq("company_id", companyId)
    .eq("status", "active")
    .limit(1);
  if (((existing ?? []) as Array<unknown>).length > 0) {
    return { ok: true, reserved: 0 };
  }

  const warehouseId = await almacenPrincipal(admin, companyId);
  if (!warehouseId) {
    return { ok: false, reserved: 0, error: "No hay almacén configurado" };
  }

  let items: Array<{ product_id: string; quantity: number }> = [];
  try {
    const { data: ci } = await admin
      .from("contract_items")
      .select("product_id, quantity")
      .eq("contract_id", contractId)
      .eq("company_id", companyId);
    items = ((ci ?? []) as Array<{ product_id: string | null; quantity: number | null }>)
      .filter((i) => i.product_id && (i.quantity ?? 0) > 0)
      .map((i) => ({ product_id: i.product_id!, quantity: i.quantity! }));
  } catch {
    /* tabla no existe */
  }
  if (items.length === 0) {
    // Sin items que reservar — no es error.
    return { ok: true, reserved: 0 };
  }

  const rows = items.map((it) => ({
    company_id: companyId,
    warehouse_id: warehouseId,
    product_id: it.product_id,
    contract_id: contractId,
    quantity: it.quantity,
    status: "active" as const,
    reserved_by: actorUserId,
  }));
  const { error } = await admin.from("stock_reservations").insert(rows);
  if (error) {
    console.error("[reservarStockContrato]", error.message);
    return { ok: false, reserved: 0, error: error.message };
  }
  return { ok: true, reserved: rows.length, warehouseId };
}
