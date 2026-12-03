/**
 * Aviso de stock bajo del cron diario (superauditoría 2026-12-03, I7). Lógica
 * pura, sin BD, para poder probarla.
 *
 * Por qué: el 61 % de los avisos `stock.low` eran «0/0 mín.» (productos sin
 * mínimo) y otro buen trozo «10/10»; además se repetían cada día mientras el
 * producto siguiera igual.
 *
 * Reglas:
 *  - Solo hay aviso si el producto tiene mínimo (> 0). Mínimo 0 o nulo = no
 *    se vigila.
 *  - [decide] Bajo = existencias < mínimo (estricto). Con 10 de mínimo y 10
 *    en almacén se tiene justo lo que se pidió; el aviso salta al bajar de ahí.
 *  - Una vez por producto hasta que se reponga: al avisar se marca
 *    `products.aviso_stock_bajo_at`; mientras siga bajo no se repite; cuando
 *    vuelve a estar en el mínimo o por encima se limpia la marca y el
 *    siguiente bajón vuelve a avisar.
 *  - Empresa con los avisos de stock apagados: ni se avisa ni se marca (al
 *    volver a encenderlos, avisa de lo que siga bajo). Las marcas sí se
 *    limpian al reponer.
 */

export interface ProductoStock {
  id: string;
  company_id: string;
  name: string;
  stock_min: number | null;
  /** Marca de «ya avisado»; `undefined` si la columna aún no existe. */
  aviso_stock_bajo_at?: string | null;
}

export function esStockBajo(total: number, minimo: number | null | undefined): boolean {
  if (typeof minimo !== "number" || !Number.isFinite(minimo) || minimo <= 0) return false;
  return total < minimo;
}

export interface PlanAvisosStock {
  avisar: Array<{ company_id: string; product_id: string; name: string; quantity: number; stock_min: number }>;
  /** Productos a marcar como avisados (los de `avisar`). */
  marcar: string[];
  /** Productos repuestos (o sin mínimo) cuya marca hay que limpiar. */
  limpiar: string[];
}

export function planAvisosStockBajo(
  productos: ProductoStock[],
  totales: ReadonlyMap<string, number>,
  empresasApagadas: ReadonlySet<string>,
): PlanAvisosStock {
  const plan: PlanAvisosStock = { avisar: [], marcar: [], limpiar: [] };
  for (const p of productos) {
    const total = totales.get(p.id) ?? 0;
    const bajo = esStockBajo(total, p.stock_min);
    const marcado = !!p.aviso_stock_bajo_at;
    if (!bajo) {
      if (marcado) plan.limpiar.push(p.id);
      continue;
    }
    if (marcado) continue;
    if (empresasApagadas.has(p.company_id)) continue;
    plan.avisar.push({
      company_id: p.company_id,
      product_id: p.id,
      name: p.name,
      quantity: total,
      stock_min: p.stock_min as number,
    });
    plan.marcar.push(p.id);
  }
  return plan;
}

/** Suma de existencias por producto. */
export function totalesPorProducto(
  filas: ReadonlyArray<{ product_id: string; quantity: number | null }>,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of filas) m.set(f.product_id, (m.get(f.product_id) ?? 0) + (f.quantity ?? 0));
  return m;
}
