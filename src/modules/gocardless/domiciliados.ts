/**
 * Listas del admin para los pagos iniciales domiciliados (fase A3 del plan
 * de domiciliación, respuesta 2 de Mario: todo a mano por ahora).
 *
 * - «Por cobrar»: domiciliados con la autorización (mandato GoCardless)
 *   firmada; el admin lanza el cargo con el botón de siempre. Si ya hay un
 *   cargo vivo, se enseña su estado en vez del botón.
 * - «Sin autorización firmada»: domiciliados cuyo cliente aún no tiene un
 *   mandato que sirva para cobrar.
 *
 * Funciones puras: sin BD.
 */

export type PagoDomiciliado = {
  id: string;
  concept: string;
  amount_cents: number;
  moment: string;
  created_at: string;
  contract_id: string;
  contract_reference: string | null;
  customer_id: string;
  customer_name: string;
};

export type MandatoCobrable = { id: string; label: string; status: string };

export type FilaPorCobrar = PagoDomiciliado & {
  mandatos: MandatoCobrable[];
  /** Estado del cargo de GoCardless vivo, si lo hay (entonces no se ofrece cobrar). */
  cargoVivo: string | null;
};

export function clasificarDomiciliados(
  pagos: PagoDomiciliado[],
  mandatosPorCliente: ReadonlyMap<string, MandatoCobrable[]>,
  cargoVivoPorPago: ReadonlyMap<string, string>,
): { porCobrar: FilaPorCobrar[]; sinAutorizacion: PagoDomiciliado[] } {
  const porCobrar: FilaPorCobrar[] = [];
  const sinAutorizacion: PagoDomiciliado[] = [];
  for (const p of pagos) {
    const mandatos = mandatosPorCliente.get(p.customer_id) ?? [];
    if (mandatos.length === 0) sinAutorizacion.push(p);
    else porCobrar.push({ ...p, mandatos, cargoVivo: cargoVivoPorPago.get(p.id) ?? null });
  }
  return { porCobrar, sinAutorizacion };
}

export const TEXTO_CARGO_GC: Record<string, string> = {
  pending_customer_approval: "Esperando al cliente",
  pending_submission: "Cargo enviado a GoCardless",
  submitted: "Cargo en el banco",
  confirmed: "Cargo confirmado",
  paid_out: "Cobrado",
};
