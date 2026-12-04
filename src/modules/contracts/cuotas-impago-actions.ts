"use server";

/**
 * Impago manual de cuotas (Mario 2026-12-04; modelo de «Cracks gestión»:
 * recibo devuelto a mano y cobro posterior con su medio).
 *
 *  · Marcar IMPAGADA: solo admin de empresa. Desde «Pasada por Tadossi»,
 *    «Cobrada» o «Pendiente». El cobro pasa a 'rejected' (la cartera de
 *    alquileres lo pinta como «Impago»); si tenía apunte de cartera con
 *    dinero, se deshace su cobro de factura y el apunte queda rechazado.
 *  · Marcar COBRADA (con método): solo admin de empresa. Desde «Impagada» o
 *    «Pendiente». Si la cuota tiene apunte de cartera y factura (contratos
 *    por transferencia), se cobra por el camino único (registrarCobroFactura).
 *
 * Cada cambio deja un evento en `events` (subject contract). Cliente admin
 * siempre filtrado por company_id; los cambios de estado llevan guarda del
 * estado leído (dos clics = un cambio).
 */
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { periodoDeConceptoCuota } from "@/modules/invoices/cuotas-logica";
import {
  ETIQUETA_ESTADO_CUOTA,
  estadoCuota,
  transicionCobro,
  transicionImpago,
  type EstadoCuota,
} from "@/modules/invoices/cuotas-estado";
import { puedeGestionarImpagos } from "./cuotas-historial-servidor";

type Resultado = { ok: true; estado: EstadoCuota } | { ok: false; error: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

interface PagoLeido {
  id: string;
  contract_id: string;
  concept: string;
  amount_cents: number;
  status: string;
  periodo: string | null;
  wallet_entry_id: string | null;
  pasada_tadossi_at: string | null;
  impagada_at: string | null;
}

const ESTADOS_WALLET_CON_DINERO = ["collected", "pending_settlement", "validated", "settled"];

async function leerPago(admin: Admin, companyId: string, paymentId: string): Promise<PagoLeido> {
  const { data, error } = await admin
    .from("contract_payments")
    .select("id, contract_id, concept, amount_cents, status, periodo, wallet_entry_id, pasada_tadossi_at, impagada_at")
    .eq("id", paymentId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Cuota no encontrada");
  const p = data as PagoLeido;
  if (!p.periodo && !periodoDeConceptoCuota(p.concept)) {
    throw new Error("Solo se pueden marcar así las cuotas mensuales");
  }
  return p;
}

async function sesionAdmin() {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  if (!puedeGestionarImpagos(session)) throw new Error("Solo la administración de la empresa puede marcar impagos y cobros");
  return { session, companyId: session.company_id };
}

function revalidar(contractId: string) {
  revalidatePath(`/contratos/${contractId}`);
  revalidatePath("/contratos/impagos");
  revalidatePath("/contratos/alquileres");
}

async function aplicarCambio(admin: Admin, companyId: string, p: PagoLeido, update: Record<string, unknown>) {
  const { data, error } = await admin
    .from("contract_payments")
    .update(update)
    .eq("id", p.id)
    .eq("company_id", companyId)
    // Guarda de concurrencia: solo si sigue como se leyó.
    .eq("status", p.status)
    .select("id");
  if (error) throw new Error(error.message);
  if (((data ?? []) as unknown[]).length === 0) {
    throw new Error("La cuota ha cambiado mientras tanto. Recarga la página.");
  }
}

export async function marcarCuotaImpagadaAction(input: { paymentId: string; motivo?: string | null }): Promise<Resultado> {
  try {
    const { session, companyId } = await sesionAdmin();
    const admin = createAdminClient() as Admin;
    const p = await leerPago(admin, companyId, String(input?.paymentId ?? ""));
    const t = transicionImpago(p, {
      ahora: new Date().toISOString(),
      usuarioId: session.user_id,
      motivo: typeof input?.motivo === "string" ? input.motivo : null,
    });
    if (!t.ok) return { ok: false, error: t.error };
    await aplicarCambio(admin, companyId, p, t.update);

    // Apunte de cartera de la cuota (contratos por transferencia): si ya
    // tenía dinero, se deshace el cobro de su factura; queda rechazado para
    // que la reconciliación no vuelva a dar la cuota por cobrada.
    let avisoCartera: string | null = null;
    if (p.wallet_entry_id) {
      try {
        const { data: w } = await admin
          .from("wallet_entries")
          .select("id, status")
          .eq("id", p.wallet_entry_id)
          .eq("company_id", companyId)
          .maybeSingle();
        const we = w as { id: string; status: string } | null;
        if (we && we.status !== "rejected" && we.status !== "cancelled") {
          if (ESTADOS_WALLET_CON_DINERO.includes(we.status)) {
            const { anularCobroDeWallet } = await import("@/modules/invoices/cobros");
            await anularCobroDeWallet({ admin, companyId, walletEntryId: we.id });
          }
          const { error: wErr } = await admin
            .from("wallet_entries")
            .update({ status: "rejected", rejected_reason: "Cuota marcada como impagada" })
            .eq("id", we.id)
            .eq("company_id", companyId);
          if (wErr) throw new Error(wErr.message);
        }
      } catch (e) {
        avisoCartera = e instanceof Error ? e.message : String(e);
        console.error("[marcarCuotaImpagada] cartera:", e);
      }
    }

    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "contract",
      subject_id: p.contract_id,
      kind: "contract_payment.marked_unpaid",
      payload: {
        contract_payment_id: p.id,
        periodo: p.periodo ?? periodoDeConceptoCuota(p.concept),
        amount_cents: p.amount_cents,
        motivo: t.update.impago_motivo ?? null,
        desde: ETIQUETA_ESTADO_CUOTA[t.desde],
      },
      actor_user_id: session.user_id,
    });
    revalidar(p.contract_id);
    if (avisoCartera) {
      return { ok: false, error: `Cuota marcada como impagada, pero no se pudo actualizar su apunte de cartera: ${avisoCartera}` };
    }
    return { ok: true, estado: "impagada" };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function marcarCuotaCobradaAction(input: { paymentId: string; metodo: string }): Promise<Resultado> {
  try {
    const { session, companyId } = await sesionAdmin();
    const admin = createAdminClient() as Admin;
    const p = await leerPago(admin, companyId, String(input?.paymentId ?? ""));
    const ahora = new Date().toISOString();
    const metodo = String(input?.metodo ?? "");
    const t = transicionCobro(p, { ahora, usuarioId: session.user_id, metodo });
    if (!t.ok) return { ok: false, error: t.error };

    // Si hay apunte de cartera, se valida con el método elegido y se aplica a
    // su factura (si la tiene) ANTES de dar la cuota por cobrada.
    if (p.wallet_entry_id) {
      const { data: w } = await admin
        .from("wallet_entries")
        .select("id, status, invoice_id, amount_cents, concept")
        .eq("id", p.wallet_entry_id)
        .eq("company_id", companyId)
        .maybeSingle();
      const we = w as { id: string; status: string; invoice_id: string | null; amount_cents: number; concept: string } | null;
      if (we && (we.status === "pending" || we.status === "rejected")) {
        const final = metodo === "cash" ? "settled" : "validated";
        const { data: upd, error: wErr } = await admin
          .from("wallet_entries")
          .update({
            status: final,
            method: metodo,
            collected_at: ahora,
            collected_by_user_id: session.user_id,
            validated_at: ahora,
            validated_by_user_id: session.user_id,
            rejected_reason: null,
            ...(final === "settled" ? { settled_at: ahora } : {}),
          })
          .eq("id", we.id)
          .eq("company_id", companyId)
          .in("status", ["pending", "rejected"])
          .select("id");
        if (wErr) throw new Error(wErr.message);
        if (((upd ?? []) as unknown[]).length > 0 && we.invoice_id) {
          const { registrarCobroFactura } = await import("@/modules/invoices/cobros");
          await registrarCobroFactura({
            admin,
            companyId,
            invoiceId: we.invoice_id,
            importeCents: we.amount_cents,
            walletEntryId: we.id,
            usuarioId: session.user_id,
            permitirBorrador: true,
            notas: we.concept,
          });
          revalidatePath("/facturas");
        }
      }
    }
    await aplicarCambio(admin, companyId, p, t.update);

    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "contract",
      subject_id: p.contract_id,
      kind: "contract_payment.marked_paid",
      payload: {
        contract_payment_id: p.id,
        periodo: p.periodo ?? periodoDeConceptoCuota(p.concept),
        amount_cents: p.amount_cents,
        metodo,
        desde: ETIQUETA_ESTADO_CUOTA[t.desde],
      },
      actor_user_id: session.user_id,
    });
    revalidar(p.contract_id);
    revalidatePath("/wallet");
    return { ok: true, estado: estadoCuota({ status: "validated", impagada_at: p.impagada_at }) };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
