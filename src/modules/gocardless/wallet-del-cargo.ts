/**
 * Apunte de wallet de un cargo de GoCardless (guarda 6 de doble cobro, A0).
 *
 * Antes `_createPayment` insertaba SIEMPRE un apunte nuevo, aunque el pago
 * del contrato ya tuviera el suyo (el que se crea al firmar, `pending`): el
 * mismo pago salía dos veces en /wallet. Ahora, si el pago tiene un apunte
 * vivo y todavía `pending`, se reutiliza y se deja como lo habría dejado el
 * insert (método domiciliación, pendiente de confirmación bancaria). Si no
 * hay apunte, o el que hay ya no está pendiente, se inserta como antes.
 *
 * Sin "use server": lo llama la acción de GoCardless.
 */

import { findLiveWalletEntryForPayment } from "@/modules/wallet/entry-for-payment";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export const NOTA_CARGO_GC = "GoCardless · pendiente confirmación bancaria";

export type DatosApunteCargo = {
  companyId: string;
  customerId: string;
  contractId: string | null;
  contractPaymentId: string | null;
  invoiceId: string | null;
  concepto: string;
  importeCents: number;
  userId: string;
  ahora: string;
};

/** Devuelve el id del apunte (reutilizado o nuevo), o null si no se pudo escribir. */
export async function apunteWalletDelCargo(db: Db, d: DatosApunteCargo): Promise<string | null> {
  if (d.contractPaymentId) {
    const vivo = await findLiveWalletEntryForPayment(db, d.companyId, d.contractPaymentId);
    if (vivo) {
      const { data: fila } = await db
        .from("wallet_entries")
        .select("id, status")
        .eq("id", vivo)
        .eq("company_id", d.companyId)
        .maybeSingle();
      if ((fila as { status: string } | null)?.status === "pending") {
        const cambios: Record<string, unknown> = {
          method: "direct_debit",
          status: "pending",
          amount_cents: d.importeCents,
          collected_by_user_id: d.userId,
          collected_at: d.ahora,
          notes: NOTA_CARGO_GC,
        };
        if (d.invoiceId) cambios.invoice_id = d.invoiceId;
        const { data: upd, error } = await db
          .from("wallet_entries")
          .update(cambios)
          .eq("id", vivo)
          .eq("company_id", d.companyId)
          .eq("status", "pending")
          .select("id");
        if (!error && Array.isArray(upd) && upd.length > 0) return vivo;
        if (error) console.error("[gocardless wallet] reutilizar apunte falló:", error.message);
        // Si cambió entre medias, se cae al insert de siempre.
      }
    }
  }

  const { data: nuevo, error } = await db
    .from("wallet_entries")
    .insert({
      company_id: d.companyId,
      customer_id: d.customerId,
      contract_id: d.contractId,
      contract_payment_id: d.contractPaymentId,
      // C3: el cobro queda atado a su factura → al confirmarse se aplica a ella.
      invoice_id: d.invoiceId,
      concept: d.concepto,
      amount_cents: d.importeCents,
      method: "direct_debit",
      status: "pending",
      collected_by_user_id: d.userId,
      collected_at: d.ahora,
      notes: NOTA_CARGO_GC,
    })
    .select("id")
    .single();
  if (error) {
    // El cargo YA existe en GoCardless: se registra igualmente el pago para
    // que el webhook lo encuentre; el wallet se podrá rehacer a mano.
    console.error("[gocardless create payment] wallet_entry falló:", error);
    return null;
  }
  return (nuevo as { id: string } | null)?.id ?? null;
}
