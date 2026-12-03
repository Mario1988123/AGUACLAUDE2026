/**
 * Lecturas de stock con variantes (I4). Sin "use server": reciben el cliente
 * admin y las llaman otras acciones del servidor ya autorizadas.
 * La regla está en `stock-variantes.ts`.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/** Ids de las variantes (activas, sin borrar) de cada gama de la lista. */
export async function variantesDeGamas(
  admin: Admin,
  companyId: string,
  productIds: string[],
): Promise<Record<string, string[]>> {
  const ids = Array.from(new Set(productIds.filter(Boolean)));
  if (ids.length === 0) return {};
  try {
    const { data, error } = await admin
      .from("products")
      .select("id, gama_id")
      .eq("company_id", companyId)
      .in("gama_id", ids)
      .is("deleted_at", null);
    if (error) return {};
    const out: Record<string, string[]> = {};
    for (const r of (data ?? []) as Array<{ id: string; gama_id: string }>) {
      (out[r.gama_id] ??= []).push(r.id);
    }
    return out;
  } catch {
    // Sin la columna gama_id (migración no aplicada): sin variantes, como antes.
    return {};
  }
}

/** Todos los ids a leer de warehouse_stock: los productos y sus variantes. */
export function idsConVariantes(productIds: string[], variantesDe: Record<string, string[]>): string[] {
  const s = new Set(productIds.filter(Boolean));
  for (const id of productIds) for (const v of variantesDe[id] ?? []) s.add(v);
  return Array.from(s);
}
