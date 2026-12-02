/**
 * De dónde sale el material de una instalación (respuesta 3 de Mario,
 * 2026-12-02). Lógica pura, sin BD.
 *
 *  - El almacén principal es el que la instalación tenga puesto a mano
 *    (`source_warehouse_id`) o, si no, la furgoneta del técnico asignado.
 *  - Lo que falte en el principal sale del almacén que el técnico diga en
 *    «¿De dónde lo has cogido?» (otro almacén u otra furgoneta).
 *  - Nunca bloquea: lo que no cubra nadie queda como falta y se avisa.
 */

export type Linea = { product_id: string; quantity: number };

/** Suma las cantidades por producto (un pack puede repetir producto). */
export function agruparPorProducto(lineas: Linea[]): Linea[] {
  const m = new Map<string, number>();
  for (const l of lineas) {
    const q = Number(l.quantity) || 0;
    if (!l.product_id || q <= 0) continue;
    m.set(l.product_id, (m.get(l.product_id) ?? 0) + q);
  }
  return Array.from(m, ([product_id, quantity]) => ({ product_id, quantity }));
}

export function almacenPrincipal(p: {
  sourceWarehouseId: string | null;
  furgonetaTecnicoId: string | null;
}): string | null {
  return p.sourceWarehouseId ?? p.furgonetaTecnicoId ?? null;
}

export type Falta = { product_id: string; necesita: number; hay: number; falta: number };

/** Productos que el principal no cubre (con `disponible` = unidades «new»). */
export function faltasEnPrincipal(
  necesidad: Linea[],
  disponible: Record<string, number>,
): Falta[] {
  return agruparPorProducto(necesidad)
    .map((l) => {
      const hay = Math.max(0, disponible[l.product_id] ?? 0);
      return { product_id: l.product_id, necesita: l.quantity, hay, falta: Math.max(0, l.quantity - hay) };
    })
    .filter((f) => f.falta > 0);
}

/**
 * Origen elegido por producto, descartando el propio principal y los
 * almacenes que no son de la empresa (`validos`). El último gana.
 */
export function origenesValidos(
  origenes: Array<{ product_id: string; warehouse_id: string }>,
  principalId: string | null,
  validos: Set<string>,
): Map<string, string> {
  const m = new Map<string, string>();
  for (const o of origenes) {
    if (o.warehouse_id === principalId) continue;
    if (!validos.has(o.warehouse_id)) continue;
    m.set(o.product_id, o.warehouse_id);
  }
  return m;
}
