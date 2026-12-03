import "server-only";

import { cobroConfirmado } from "./reglas-cobro";

/**
 * Enlaza un cobro del wallet a su factura (solo si nadie lo enlazó entre
 * medias) y, si el cobro está CONFIRMADO (validado o liquidado), lo aplica a
 * la factura.
 *
 * I6 (superauditoría 2026-12-03): un cobro «cobrado · pendiente de banco» o un
 * efectivo sin liquidar queda enlazado pero NO paga la factura; al validarlo,
 * `validateWalletEntryAction` lo aplica (ya lo hace con wallet.invoice_id).
 * Antes la factura nacía pagada con un cobro que el banco aún no había
 * confirmado y, si luego se rechazaba, seguía pagada.
 *
 * Lo usan «Facturar» desde el wallet y la factura de venta del contrato (I2).
 * Sin sesión: quien llama ya ha comprobado permisos y empresa.
 */
export async function enlazarWalletAFactura(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
  usuarioId: string,
  w: { id: string; amount_cents: number; concept: string; status: string },
  invoiceId: string,
): Promise<{ ok: true; aplicado: boolean } | { ok: false; error: string }> {
  const { data: linked, error: linkErr } = await admin
    .from("wallet_entries")
    .update({ invoice_id: invoiceId })
    .eq("id", w.id)
    .eq("company_id", companyId)
    .is("invoice_id", null)
    .select("id");
  if (linkErr) return { ok: false, error: linkErr.message };
  if (((linked ?? []) as unknown[]).length === 0) {
    return { ok: false, error: "Este cobro se facturó a la vez desde otra pestaña." };
  }
  if (!cobroConfirmado(w.status)) return { ok: true, aplicado: false };
  try {
    const { registrarCobroFactura } = await import("@/modules/invoices/cobros");
    await registrarCobroFactura({
      admin,
      companyId,
      invoiceId,
      importeCents: w.amount_cents,
      walletEntryId: w.id,
      usuarioId,
      permitirBorrador: true,
      notas: w.concept,
    });
    return { ok: true, aplicado: true };
  } catch (e) {
    console.error("[enlazarWalletAFactura] registrar cobro falló:", e);
    return {
      ok: false,
      error: `no se pudo marcar cobrada: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
