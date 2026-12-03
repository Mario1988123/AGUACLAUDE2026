import "server-only";

// Lecturas en lote del aviso de stock bajo del cron diario (superauditoría
// 2026-12-03, I7). Antes se leía `warehouse_stock` producto a producto (la
// función `get_low_stock_products` no existe en producción).

import {
  planAvisosStockBajo,
  totalesPorProducto,
  type PlanAvisosStock,
  type ProductoStock,
} from "./aviso-stock-bajo-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const TRAMO = 1000;

/** Pagina una consulta y LANZA si un tramo falla (un total a medias daría avisos falsos). */
async function leerTodo<T>(
  pagina: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let desde = 0; ; desde += TRAMO) {
    const { data, error } = await pagina(desde, desde + TRAMO - 1);
    if (error) throw new Error(error.message);
    const filas = data ?? [];
    out.push(...filas);
    if (filas.length < TRAMO) return out;
  }
}

/**
 * Calcula el plan de avisos para las empresas dadas. `conMarca` indica si la
 * columna `products.aviso_stock_bajo_at` existe (migración 20261203160000);
 * sin ella el llamador debe deduplicar como antes (24 h).
 */
export async function calcularAvisosStockBajo(
  admin: Admin,
  empresas: string[],
  apagadas: ReadonlySet<string>,
): Promise<{ plan: PlanAvisosStock; conMarca: boolean }> {
  if (empresas.length === 0) return { plan: { avisar: [], marcar: [], limpiar: [] }, conMarca: true };

  const leerProductos = (cols: string) =>
    leerTodo<ProductoStock>((desde, hasta) =>
      admin
        .from("products")
        .select(cols)
        .eq("stock_managed", true)
        .is("deleted_at", null)
        .in("company_id", empresas)
        .order("id")
        .range(desde, hasta),
    );
  let conMarca = true;
  let productos: ProductoStock[];
  try {
    productos = await leerProductos("id, company_id, name, stock_min, aviso_stock_bajo_at");
  } catch (e) {
    if (!/aviso_stock_bajo_at/i.test(e instanceof Error ? e.message : String(e))) throw e;
    conMarca = false;
    productos = await leerProductos("id, company_id, name, stock_min");
  }

  // Solo hace falta el stock de los que tienen mínimo o una marca que limpiar.
  const vigilados = productos.filter(
    (p) => (typeof p.stock_min === "number" && p.stock_min > 0) || !!p.aviso_stock_bajo_at,
  );
  if (vigilados.length === 0) return { plan: { avisar: [], marcar: [], limpiar: [] }, conMarca };

  const filas: Array<{ product_id: string; quantity: number | null }> = [];
  const ids = vigilados.map((p) => p.id);
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    filas.push(
      ...(await leerTodo<{ product_id: string; quantity: number | null }>((desde, hasta) =>
        admin
          .from("warehouse_stock")
          .select("product_id, quantity")
          .in("product_id", lote)
          .order("id")
          .range(desde, hasta),
      )),
    );
  }

  return {
    plan: planAvisosStockBajo(vigilados, totalesPorProducto(filas), apagadas),
    conMarca,
  };
}

/** Guarda las marcas: avisados ahora y repuestos. Lanza si falla. */
export async function guardarMarcasStockBajo(
  admin: Admin,
  avisados: string[],
  repuestos: string[],
): Promise<void> {
  for (let i = 0; i < avisados.length; i += 100) {
    const { error } = await admin
      .from("products")
      .update({ aviso_stock_bajo_at: new Date().toISOString() })
      .in("id", avisados.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
  for (let i = 0; i < repuestos.length; i += 100) {
    const { error } = await admin
      .from("products")
      .update({ aviso_stock_bajo_at: null })
      .in("id", repuestos.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
}
