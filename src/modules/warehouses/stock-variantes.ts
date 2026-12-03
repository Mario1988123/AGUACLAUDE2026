/**
 * Stock de una gama guardado en sus variantes (Superauditoría 2026-12-03, I4).
 * Lógica pura, sin BD.
 *
 * Se vende la gama (products.gama_id = null) y a veces el stock está dado de
 * alta en una variante (products.gama_id = la gama): p. ej. Basic S Compact
 * tiene 0 en la gama y 10 en la variante COMPACT.
 *
 * Regla mínima segura [decide]:
 *  - Primero cuenta y se descuenta el stock del propio producto de la línea.
 *  - Si no llega y en ese almacén hay UNA sola variante con stock, se cuenta
 *    y se descuenta de ella (no hay nada que elegir: es la que hay).
 *  - Si hay VARIAS variantes con stock no se adivina: no se cuentan ni se
 *    descuentan; queda como falta, con aviso a la oficina para que cuadre
 *    qué variante salió. (Pedir la variante al técnico en el parte sería el
 *    paso siguiente si esto pasa a menudo.)
 */

export type StockVariante = { id: string; hay: number };

/** La única variante con stock, o null si no hay ninguna o hay varias. */
export function varianteUnicaConStock(variantes: StockVariante[]): StockVariante | null {
  const con = variantes.filter((v) => (Number(v.hay) || 0) > 0);
  return con.length === 1 ? con[0]! : null;
}

/** ¿Hay varias variantes con stock? (el caso que no se adivina). */
export function variantesAmbiguas(variantes: StockVariante[]): boolean {
  return variantes.filter((v) => (Number(v.hay) || 0) > 0).length > 1;
}

/**
 * Unidades disponibles por producto en un almacén contando las variantes:
 * las del producto más las de su única variante con stock.
 *
 * @param porProducto unidades «new» del almacén por product_id (incluidas las variantes)
 * @param variantesDe ids de las variantes de cada gama (vacío o ausente = sin variantes)
 */
export function stockConVariantes(
  porProducto: Record<string, number>,
  variantesDe: Record<string, string[]>,
  productIds: string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of productIds) {
    const propio = Math.max(0, Number(porProducto[id]) || 0);
    const vars = (variantesDe[id] ?? []).map((v) => ({ id: v, hay: Math.max(0, Number(porProducto[v]) || 0) }));
    const unica = varianteUnicaConStock(vars);
    out[id] = propio + (unica ? unica.hay : 0);
  }
  return out;
}
