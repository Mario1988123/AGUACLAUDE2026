import "server-only";

import { decidirCobroCuotaAlAnular, notasPagoCuotaAnulada } from "./cuotas-logica";

/**
 * I3 (superauditoría 2026-12-03) · Al anular, borrar o rectificar la factura
 * de una CUOTA mensual (billing_period + contrato), su cobro domiciliado deja
 * de cobrarse: el `contract_payment` pendiente y su wallet se cancelan. Antes
 * seguían pendientes y la siguiente remesa SEPA se lo cargaba al cliente, el
 * wallet quedaba pendiente para siempre y el cron no regeneraba el mes.
 *
 * Si el cobro está en una remesa, en un cargo de GoCardless en curso o ya hay
 * dinero cobrado, NO se toca: se avisa a la oficina (y un wallet con dinero se
 * desvincula de la factura anulada para que vuelva a «pendiente de facturar»).
 *
 * Con `regenerar`, el pago cancelado lleva la marca para que el cron diario
 * vuelva a crear la cuota de ese mes (si sigue dentro de su ventana de
 * recuperación y el contrato sigue facturándose).
 *
 * Se llama ANTES de borrar el borrador (después no se sabría qué cobros
 * eran suyos) o DESPUÉS de anularla. Sin sesión: quien llama ya comprobó que
 * es admin de la empresa. Nunca lanza: los fallos van como avisos.
 */
export async function anularCobroCuotaDeFactura(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any;
  companyId: string;
  invoiceId: string;
  usuarioId: string | null;
  regenerar?: boolean;
}): Promise<{ cancelados: number; avisos: string[] }> {
  const { admin, companyId, invoiceId } = args;
  const avisos: string[] = [];
  let cancelados = 0;
  try {
    const { data: inv } = await admin
      .from("invoices")
      .select("id, contract_id, billing_period, full_reference, kind, maintenance_contract_id, financier_id")
      .eq("id", invoiceId)
      .eq("company_id", companyId)
      .maybeSingle();
    const f = inv as {
      id: string;
      contract_id: string | null;
      billing_period: string | null;
      full_reference: string;
      kind: string;
      maintenance_contract_id: string | null;
      financier_id: string | null;
    } | null;
    if (!f || f.kind !== "invoice" || !f.contract_id || !f.billing_period) return { cancelados, avisos };
    if (f.maintenance_contract_id || f.financier_id) return { cancelados, avisos };

    type W = { id: string; status: string; contract_payment_id: string | null };
    type P = { id: string; status: string; sepa_batch_id: string | null; notes: string | null };
    const { data: wsRaw, error: wErr } = await admin
      .from("wallet_entries")
      .select("id, status, contract_payment_id")
      .eq("company_id", companyId)
      .eq("invoice_id", invoiceId);
    if (wErr) throw new Error(wErr.message);
    const wallets = (wsRaw ?? []) as W[];

    // Pagos: los enlazados desde el wallet; si no hay wallet, el cobro de la
    // cuota de ese mes del contrato.
    let pagos: P[] = [];
    const idsPago = wallets.map((w) => w.contract_payment_id).filter((x): x is string => !!x);
    if (idsPago.length > 0) {
      const { data, error } = await admin
        .from("contract_payments")
        .select("id, status, sepa_batch_id, notes")
        .eq("company_id", companyId)
        .in("id", idsPago);
      if (error) throw new Error(error.message);
      pagos = (data ?? []) as P[];
    } else {
      const { data, error } = await admin
        .from("contract_payments")
        .select("id, status, sepa_batch_id, notes")
        .eq("company_id", companyId)
        .eq("contract_id", f.contract_id)
        .ilike("concept", `Cuota mensual%${f.billing_period}%`)
        .neq("status", "cancelled");
      if (error) throw new Error(error.message);
      pagos = (data ?? []) as P[];
    }

    // Parejas pago ↔ wallet (un pago puede no tener wallet y al revés).
    const parejas: Array<{ pago: P | null; wallet: W | null }> = [];
    for (const p of pagos) parejas.push({ pago: p, wallet: wallets.find((w) => w.contract_payment_id === p.id) ?? null });
    for (const w of wallets) {
      if (!parejas.some((x) => x.wallet?.id === w.id)) parejas.push({ pago: null, wallet: w });
    }

    const { contarCargosGcVivos } = await import("@/modules/gocardless/guardas-doble-cobro");
    for (const { pago, wallet } of parejas) {
      let cargosGcVivos = 0;
      if (pago) {
        try {
          cargosGcVivos = await contarCargosGcVivos(admin, companyId, pago.id);
        } catch (e) {
          // Falla cerrado: sin poder comprobarlo, no se cancela; se avisa.
          cargosGcVivos = 1;
          console.error("[anularCobroCuota] GoCardless:", e);
        }
      }
      const d = decidirCobroCuotaAlAnular({ pago, cargosGcVivos, wallet });
      if (d.accion === "nada") continue;
      if (d.accion === "avisar") {
        avisos.push(d.motivo);
        if (d.desvincularWallet && wallet) {
          const { error } = await admin
            .from("wallet_entries")
            .update({ invoice_id: null })
            .eq("id", wallet.id)
            .eq("company_id", companyId)
            .eq("invoice_id", invoiceId);
          if (error) avisos.push(`no se pudo desvincular el cobro: ${error.message}`);
        }
        continue;
      }
      // Cancelar: compare-and-set (solo si sigue pendiente y fuera de remesa).
      if (pago && pago.status !== "cancelled") {
        const { data: upd, error } = await admin
          .from("contract_payments")
          .update({
            status: "cancelled",
            notes: notasPagoCuotaAnulada(pago.notes, f.full_reference, !!args.regenerar),
          })
          .eq("id", pago.id)
          .eq("company_id", companyId)
          .in("status", ["pending", "rejected"])
          .is("sepa_batch_id", null)
          .select("id");
        if (error) {
          avisos.push(`no se pudo cancelar el cobro de la cuota: ${error.message}`);
          continue;
        }
        if (((upd ?? []) as unknown[]).length === 0) {
          avisos.push("el cobro de la cuota cambió mientras se anulaba: revísalo");
          continue;
        }
        cancelados += 1;
      }
      if (wallet && (wallet.status === "pending" || wallet.status === "rejected")) {
        const { cancelarCobrosWallet } = await import("@/modules/wallet/cancelar");
        await cancelarCobrosWallet(
          admin,
          { companyId, id: wallet.id, estados: ["pending", "rejected"] },
          `Factura ${f.full_reference} anulada`,
          args.usuarioId,
        );
      }
    }

    if (avisos.length > 0) {
      try {
        const { notifyByRoles } = await import("@/modules/notifications/notifier");
        await notifyByRoles(companyId, ["company_admin"], {
          kind: "invoice.cuota_anulada_con_cobro",
          category: "alert",
          severity: "warning",
          title: `Factura ${f.full_reference} anulada: revisa su cobro`,
          body: `Cuota ${f.billing_period}: ${avisos.join(" · ")}`,
          subject_type: "invoice",
          subject_id: invoiceId,
          action_url: `/contratos/${f.contract_id}`,
        });
      } catch (e) {
        console.error("[anularCobroCuota] aviso:", e);
      }
    }
  } catch (e) {
    avisos.push(e instanceof Error ? e.message : String(e));
    console.error("[anularCobroCuota]", e);
  }
  return { cancelados, avisos };
}
