"use server";

import { adjustStockBatch } from "./adjust-stock";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";

/**
 * Importación masiva de stock inicial desde CSV.
 *
 * Formato del CSV (separador `,` o `;`, con cabecera):
 *   product_reference,quantity,location_code,notes
 *
 * Reglas:
 *  - product_reference: matchea contra products.internal_reference o,
 *    si falla, contra products.name (case-insensitive).
 *  - quantity: entero positivo.
 *  - location_code (opcional): código compuesto de ubicación
 *    (ej "22C"). Debe existir en el almacén.
 *  - notes (opcional): aparece en stock_movements.notes.
 *
 * Solo admin / director técnico.
 */
export async function importStockCsvAction(input: {
  warehouse_id: string;
  csv_text: string;
}): Promise<{
  ok: boolean;
  inserted: number;
  errors: Array<{ line: number; reference: string; reason: string }>;
}> {
  const session = await requireSession();
  if (
    !session.is_superadmin &&
    !session.roles.includes("company_admin") &&
    !session.roles.includes("technical_director")
  ) {
    throw new Error("Solo admin/director técnico");
  }
  if (!session.company_id) throw new Error("Sin empresa");
  // SEGURIDAD: el admin client salta RLS → verificar que el almacén es tuyo
  // antes de importar stock en él.
  const { assertWarehouseCompany } = await import("./ownership");
  await assertWarehouseCompany(input.warehouse_id, session.company_id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const text = (input.csv_text ?? "").trim();
  if (!text) return { ok: false, inserted: 0, errors: [{ line: 0, reference: "", reason: "CSV vacío" }] };

  // Detectar separador
  const firstLine = text.split(/\r?\n/)[0]!;
  const sep = firstLine.includes(";") ? ";" : ",";

  const rows = text.split(/\r?\n/).filter((r) => r.trim().length > 0);
  if (rows.length < 2) {
    return { ok: false, inserted: 0, errors: [{ line: 0, reference: "", reason: "Sin filas de datos" }] };
  }
  const header = rows[0]!.split(sep).map((c) => c.trim().toLowerCase());
  const colIdx = {
    product_reference: header.indexOf("product_reference"),
    quantity: header.indexOf("quantity"),
    location_code: header.indexOf("location_code"),
    notes: header.indexOf("notes"),
  };
  if (colIdx.product_reference < 0 || colIdx.quantity < 0) {
    return {
      ok: false,
      inserted: 0,
      errors: [
        {
          line: 1,
          reference: "",
          reason: "Faltan columnas obligatorias product_reference y quantity",
        },
      ],
    };
  }

  // Cargamos productos y ubicaciones del almacén una sola vez
  const { data: prodsRaw } = await admin
    .from("products")
    .select("id, name, internal_reference")
    .eq("company_id", session.company_id)
    .is("deleted_at", null);
  type P = { id: string; name: string; internal_reference: string | null };
  const products = (prodsRaw ?? []) as P[];

  const { data: locsRaw } = await admin
    .from("warehouse_locations")
    .select("id, code")
    .eq("warehouse_id", input.warehouse_id);
  const locMap = new Map(
    ((locsRaw ?? []) as Array<{ id: string; code: string | null }>).map((l) => [
      (l.code ?? "").toUpperCase(),
      l.id,
    ]),
  );

  function findProduct(ref: string): P | null {
    const r = ref.trim();
    if (!r) return null;
    const byRef = products.find(
      (p) => (p.internal_reference ?? "").trim().toLowerCase() === r.toLowerCase(),
    );
    if (byRef) return byRef;
    const byName = products.find((p) => p.name.trim().toLowerCase() === r.toLowerCase());
    return byName ?? null;
  }

  const errors: Array<{ line: number; reference: string; reason: string }> = [];
  let inserted = 0;

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i]!.split(sep).map((c) => c.trim());
    const ref = cells[colIdx.product_reference] ?? "";
    const qtyStr = cells[colIdx.quantity] ?? "";
    const locCode = colIdx.location_code >= 0 ? cells[colIdx.location_code] ?? "" : "";
    const notes = colIdx.notes >= 0 ? cells[colIdx.notes] ?? "" : "";

    const qty = Math.floor(Number(qtyStr));
    if (!Number.isFinite(qty) || qty <= 0) {
      errors.push({ line: i + 1, reference: ref, reason: "Cantidad inválida" });
      continue;
    }
    const product = findProduct(ref);
    if (!product) {
      errors.push({ line: i + 1, reference: ref, reason: "Producto no encontrado" });
      continue;
    }
    let locationId: string | null = null;
    if (locCode) {
      locationId = locMap.get(locCode.toUpperCase()) ?? null;
      if (!locationId) {
        errors.push({
          line: i + 1,
          reference: ref,
          reason: `Ubicación ${locCode} no existe en este almacén`,
        });
        continue;
      }
    }

    // Suma ATÓMICA vía RPC adjust_stock_batch (auditoría 2026-10-01, I42).
    // Antes leer-sumar-escribir y, sin ubicación, `.eq("location_id", null)`
    // no casaba nunca (en SQL `= NULL` no es cierto): cada línea creaba una
    // fila nueva de stock en vez de sumar a la existente.
    try {
      await adjustStockBatch(session.company_id, session.user_id, [
        {
          warehouse_id: input.warehouse_id,
          product_id: product.id,
          state: "new",
          location_id: locationId,
          delta: qty,
          movement_type: "inbound",
          notes: notes || "Importación CSV stock inicial",
          reason: "csv_initial_import",
        },
      ]);
    } catch (e) {
      errors.push({
        line: i + 1,
        reference: ref,
        reason: e instanceof Error ? e.message : "No se pudo sumar el stock",
      });
      continue;
    }
    inserted += 1;
  }

  revalidatePath(`/almacenes/${input.warehouse_id}`);
  revalidatePath("/almacenes");
  return { ok: errors.length === 0, inserted, errors };
}

/**
 * Valoración total del inventario por almacén = SUM(quantity × cost_cents).
 * Devuelve además los productos con stock y SIN coste: no suman nada y la
 * pantalla avisa de ellos (Infinity veía 0 € porque ninguno tenía coste).
 */
export interface InventoryValuation {
  warehouse_id: string;
  warehouse_name: string;
  warehouse_kind: string;
  total_units: number;
  total_value_cents: number;
}

export interface ProductoSinCoste {
  product_id: string;
  nombre: string;
  unidades: number;
}

export interface ValoracionInventario {
  almacenes: InventoryValuation[];
  sinCoste: ProductoSinCoste[];
}

export async function getInventoryValuation(): Promise<ValoracionInventario> {
  const vacio: ValoracionInventario = { almacenes: [], sinCoste: [] };
  const session = await requireSession();
  if (!session.company_id) return vacio;
  // Costes solo para nivel 1/2 (D7, 2026-11-12).
  const { esNivel12 } = await import("@/shared/lib/auth/role-scope");
  if (!esNivel12(session)) return vacio;
  const companyId = session.company_id;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: warehouses } = await admin
    .from("warehouses")
    .select("id, name, kind")
    .eq("company_id", companyId)
    .is("deleted_at", null);
  const whs = (warehouses ?? []) as Array<{ id: string; name: string; kind: string }>;
  if (whs.length === 0) return vacio;

  // PostgREST corta en 1000 filas aunque pidas más: se lee por tramos.
  type S = { warehouse_id: string; product_id: string; quantity: number };
  const list = await fetchAllRows<S>(
    (from, to) =>
      admin
        .from("warehouse_stock")
        .select("warehouse_id, product_id, quantity")
        .in("warehouse_id", whs.map((w) => w.id))
        .order("warehouse_id")
        .order("product_id")
        .range(from, to),
    { label: "valoracion:warehouse_stock" },
  );

  // Productos de la empresa (no `.in(ids)`: con muchos ids la URL revienta).
  type P = { id: string; name: string; cost_cents: number | null };
  const prods = await fetchAllRows<P>(
    (from, to) =>
      admin
        .from("products")
        .select("id, name, cost_cents")
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .order("id")
        .range(from, to),
    { label: "valoracion:products" },
  );
  const prodMap = new Map(prods.map((p) => [p.id, p]));

  const almacenes = whs.map((w) => {
    const wsStocks = list.filter((s) => s.warehouse_id === w.id);
    const total_units = wsStocks.reduce((acc, r) => acc + r.quantity, 0);
    const total_value_cents = wsStocks.reduce(
      (acc, r) => acc + r.quantity * (prodMap.get(r.product_id)?.cost_cents ?? 0),
      0,
    );
    return {
      warehouse_id: w.id,
      warehouse_name: w.name,
      warehouse_kind: w.kind,
      total_units,
      total_value_cents,
    };
  });

  const unidadesSinCoste = new Map<string, number>();
  for (const s of list) {
    if (s.quantity <= 0) continue;
    const coste = prodMap.get(s.product_id)?.cost_cents ?? 0;
    if (coste > 0) continue;
    unidadesSinCoste.set(s.product_id, (unidadesSinCoste.get(s.product_id) ?? 0) + s.quantity);
  }
  const sinCoste = Array.from(unidadesSinCoste, ([product_id, unidades]) => ({
    product_id,
    nombre: prodMap.get(product_id)?.name ?? "Producto",
    unidades,
  })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  return { almacenes, sinCoste };
}
