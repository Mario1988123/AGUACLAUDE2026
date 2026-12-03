/**
 * DESCARGA de la retirada (Mario 2026-12-03). Lógica PURA, sin BD.
 *
 * El equipo retirado va al almacén donde el técnico dice que lo descarga.
 * Mientras la oficina no confirma, el stock está en la FURGONETA del técnico
 * (es donde está de verdad): al cerrar la retirada entra en la furgoneta
 * ('return') y nace una orden de descarga (loading_requests kind='descarga',
 * furgoneta → almacén elegido, 'requested'). Al confirmarla, el admin la
 * traspasa (transfer_out / transfer_in) al almacén elegido o a otro.
 *
 * Sin furgoneta, o si el destino ya es una furgoneta, no hay nada que
 * confirmar: el stock entra directamente en el destino (como siempre).
 */

export type EstadoStock = "new" | "used" | "damaged" | "refurbished";

export type AlmacenPlan = { id: string; esFurgoneta: boolean };

export type PlanDevolucion =
  | { modo: "ninguno" }
  | { modo: "directo"; almacenId: string }
  | { modo: "descarga"; furgonetaId: string; almacenId: string };

/** Nota con la que nace la orden (también la reconoce la lista de cargas). */
export const NOTA_DESCARGA = "Descarga de la retirada";

/**
 * Qué se hace con el stock de una retirada al cerrarla.
 * - `almacenElegido` solo vale si es un almacén de la empresa (está en la lista);
 *   si no, manda el de la orden.
 * - Destino furgoneta (la suya u otra) → directo: no se descarga en ningún sitio.
 */
export function planDevolucionRetirada(e: {
  destinoOrden: string | null;
  almacenElegido: string | null;
  furgonetaId: string | null;
  almacenes: AlmacenPlan[];
}): PlanDevolucion {
  const porId = new Map(e.almacenes.map((a) => [a.id.toLowerCase(), a]));
  const elegido = e.almacenElegido ? porId.get(e.almacenElegido.toLowerCase()) ?? null : null;
  const almacenId = elegido?.id ?? e.destinoOrden ?? null;
  if (!almacenId) return { modo: "ninguno" };
  const destino = porId.get(almacenId.toLowerCase());
  const furgo = e.furgonetaId && porId.has(e.furgonetaId.toLowerCase()) ? e.furgonetaId : null;
  if (!furgo || furgo.toLowerCase() === almacenId.toLowerCase() || destino?.esFurgoneta) {
    return { modo: "directo", almacenId };
  }
  return { modo: "descarga", furgonetaId: furgo, almacenId };
}

/** Texto para el técnico en el paso de destino (clásico y nuevo). */
export function textoPlanDevolucion(plan: PlanDevolucion, nombre: (id: string) => string | null): string | null {
  if (plan.modo === "ninguno") return null;
  const n = nombre(plan.almacenId);
  const donde = n ? `«${n}»` : "el almacén elegido";
  if (plan.modo === "descarga") {
    return `El equipo va en tu furgoneta hasta que la oficina confirme la descarga en ${donde}.`;
  }
  return `El equipo entra directamente en ${donde}.`;
}

export type LineaDescarga = { product_id: string; quantity: number; state: EstadoStock };

/** Agrupa las líneas por (producto, estado) para la orden de descarga. */
export function agruparLineasDescarga(lineas: LineaDescarga[]): LineaDescarga[] {
  const m = new Map<string, LineaDescarga>();
  for (const l of lineas) {
    const q = Math.floor(Number(l.quantity) || 0);
    if (q <= 0) continue;
    const k = `${l.product_id}|${l.state}`;
    const prev = m.get(k);
    if (prev) prev.quantity += q;
    else m.set(k, { product_id: l.product_id, quantity: q, state: l.state });
  }
  return Array.from(m.values());
}

/** Estado de la línea de la orden: sin columna o null = 'new' (cargas de siempre). */
export function estadoDeLinea(v: unknown): EstadoStock {
  return v === "used" || v === "damaged" || v === "refurbished" ? v : "new";
}

/**
 * Destino al confirmar: el elegido por el admin (si llega y no es la propia
 * furgoneta) o el que dijo el técnico. Devuelve error legible si no vale.
 */
export function destinoAlConfirmar(e: {
  origen: string;
  actual: string;
  elegido: string | null | undefined;
}): { ok: true; destino: string; cambiado: boolean } | { ok: false; error: string } {
  const destino = (e.elegido ?? "").trim() || e.actual;
  if (destino.toLowerCase() === e.origen.toLowerCase()) {
    return { ok: false, error: "El almacén de descarga no puede ser la misma furgoneta" };
  }
  return { ok: true, destino, cambiado: destino.toLowerCase() !== e.actual.toLowerCase() };
}

/**
 * Ajustes de stock (RPC adjust_stock_batch) para confirmar UNA línea: sale de
 * la furgoneta y entra en el destino, con su estado, en la misma transacción.
 * Estricto: si en la furgoneta ya no está, la RPC falla y no mueve nada.
 */
export function ajustesConfirmarLinea(e: {
  origen: string;
  destino: string;
  ordenId: string;
  linea: LineaDescarga;
  referencia: string | null;
}) {
  const nota = `Descarga${e.referencia ? ` ${e.referencia}` : ""}`;
  return [
    {
      warehouse_id: e.origen,
      product_id: e.linea.product_id,
      state: e.linea.state,
      location_id: null,
      delta: -e.linea.quantity,
      movement_type: "transfer_out",
      destination_warehouse_id: e.destino,
      loading_request_id: e.ordenId,
      notes: nota,
    },
    {
      warehouse_id: e.destino,
      product_id: e.linea.product_id,
      state: e.linea.state,
      location_id: null,
      delta: e.linea.quantity,
      movement_type: "transfer_in",
      loading_request_id: e.ordenId,
      notes: nota,
    },
  ];
}
