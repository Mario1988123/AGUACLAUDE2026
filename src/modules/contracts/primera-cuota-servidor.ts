import "server-only";

/**
 * ¿Qué meses de un contrato tienen ya cuota mensual generada? Lo usa el
 * cambio de «1ª cuota este mes / el mes siguiente» después de firmar
 * (primera-cuota-actions.ts y la ficha del contrato).
 *
 * Mira lo mismo que el generador (registrarCuotaMensualContrato) para decidir
 * que un mes ya está gestionado, y además el wallet:
 *  - factura `invoice` no anulada con ese billing_period;
 *  - cobro «Cuota mensual · AAAA-MM» gestionado (cuotaMesYaGestionada);
 *  - apunte de wallet «Cuota mensual AAAA-MM» que no esté cancelado/rechazado.
 *
 * Admin client SIEMPRE filtrado por company_id.
 */
import { cuotaMesYaGestionada, periodoDeConceptoCuota } from "@/modules/invoices/cuotas-logica";

export async function mesesConCuotaGenerada(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
  contractId: string,
  meses: ReadonlyArray<string>,
): Promise<string[]> {
  if (meses.length === 0) return [];
  const [inv, cps, wes] = await Promise.all([
    admin
      .from("invoices")
      .select("billing_period")
      .eq("company_id", companyId)
      .eq("contract_id", contractId)
      .eq("kind", "invoice")
      .in("billing_period", [...meses])
      .not("status", "in", "(cancelled,void)")
      .is("deleted_at", null),
    admin
      .from("contract_payments")
      .select("concept, status, notes")
      .eq("company_id", companyId)
      .eq("contract_id", contractId)
      .ilike("concept", "Cuota mensual%"),
    admin
      .from("wallet_entries")
      .select("concept, status")
      .eq("company_id", companyId)
      .eq("contract_id", contractId)
      .ilike("concept", "Cuota mensual%"),
  ]);
  for (const r of [inv, cps, wes]) {
    if (r.error) throw new Error(r.error.message);
  }
  const out = new Set<string>();
  for (const f of (inv.data ?? []) as Array<{ billing_period: string | null }>) {
    if (f.billing_period && meses.includes(f.billing_period)) out.add(f.billing_period);
  }
  const pagosPorMes = new Map<string, Array<{ status: string; notes: string | null }>>();
  for (const p of (cps.data ?? []) as Array<{ concept: string | null; status: string; notes: string | null }>) {
    const mes = periodoDeConceptoCuota(p.concept);
    if (!mes || !meses.includes(mes)) continue;
    const lista = pagosPorMes.get(mes) ?? [];
    lista.push({ status: p.status, notes: p.notes });
    pagosPorMes.set(mes, lista);
  }
  for (const [mes, pagos] of pagosPorMes) {
    if (cuotaMesYaGestionada(pagos)) out.add(mes);
  }
  for (const w of (wes.data ?? []) as Array<{ concept: string | null; status: string | null }>) {
    const mes = periodoDeConceptoCuota(w.concept);
    if (mes && meses.includes(mes) && !["cancelled", "rejected"].includes(w.status ?? "")) out.add(mes);
  }
  return [...out].sort();
}
