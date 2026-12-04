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
  conceptoCobroManual,
  errorVinculoCuota,
  estadoCuota,
  filasCobroManual,
  instanteCobro,
  transicionImpago,
  validarCobroManual,
  type EstadoCuota,
} from "@/modules/invoices/cuotas-estado";
import { madridDateKey } from "@/shared/lib/format-date";
import { puedeGestionarImpagos } from "./cuotas-historial-servidor";
import { aplicarCambio, cobrarCuotaNucleo, leerPago } from "./cuotas-cobro-servidor";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Resultado = { ok: true; estado: EstadoCuota } | { ok: false; error: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const ESTADOS_WALLET_CON_DINERO = ["collected", "pending_settlement", "validated", "settled"];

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
    const metodo = String(input?.metodo ?? "");
    const r = await cobrarCuotaNucleo({
      admin,
      companyId,
      usuarioId: session.user_id,
      p,
      metodo,
      ahora: new Date().toISOString(),
    });
    if (!r.ok) return { ok: false, error: r.error };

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
        desde: ETIQUETA_ESTADO_CUOTA[r.desde],
        wallet_entry_id: r.walletEntryId,
        apunte_cartera: r.apunte,
      },
      actor_user_id: session.user_id,
    });
    revalidar(p.contract_id);
    revalidatePath("/wallet");
    if (r.apunte === "reutilizar") revalidatePath("/facturas");
    return {
      ok: true,
      estado: estadoCuota({ status: "validated", impagada_at: p.impagada_at }),
    };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * «Añadir cobro manual» en el historial de pagos (Mario 2026-12-04). Solo
 * admin de empresa. Importe, fecha, método (efectivo, tarjeta, bizum o
 * transferencia) y concepto; opcionalmente vinculado a una cuota impagada o
 * pendiente, que pasa a cobrada (sin duplicar: es el mismo camino que
 * «Marcar cobrada»). Siempre deja su apunte en la cartera y un evento. El
 * pago y el apunte nacen YA VALIDADOS con la fecha real (Mario 2026-12-04:
 * lo registra la administración, no hay nada que validar después).
 *
 * Dos clics = un cobro: el suelo usa la clave de idempotencia del formulario
 * como id del pago (un segundo insert choca con la clave primaria); el
 * vinculado, la guarda de estado de la cuota.
 */
export async function registrarCobroManualAction(input: {
  contractId: string;
  clave: string;
  importeCents: number;
  fecha: string;
  metodo: string;
  motivo: string;
  nota?: string | null;
  cuotaId?: string | null;
}): Promise<{ ok: true; repetido: boolean } | { ok: false; error: string }> {
  try {
    const { session, companyId } = await sesionAdmin();
    const admin = createAdminClient() as Admin;
    const clave = String(input?.clave ?? "");
    if (!UUID.test(clave)) return { ok: false, error: "Recarga la página e inténtalo de nuevo." };
    const hoy = madridDateKey(new Date());
    const v = validarCobroManual(input ?? {}, hoy);
    if (!v.ok) return { ok: false, error: v.error };

    const contractId = String(input?.contractId ?? "");
    const { data: c, error: cErr } = await admin
      .from("contracts")
      .select("id, customer_id, signed_at")
      .eq("id", contractId)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    const contrato = c as { id: string; customer_id: string | null; signed_at: string | null } | null;
    if (!contrato) return { ok: false, error: "Contrato no encontrado" };
    if (!contrato.signed_at) return { ok: false, error: "El contrato aún no está firmado." };

    const ahora = new Date().toISOString();
    const cuando = instanteCobro(v.fecha, hoy, ahora);
    const evento = {
      importe_cents: v.importeCents,
      fecha: v.fecha,
      metodo: v.metodo,
      motivo: v.motivo,
      nota: v.nota,
    };

    // Vinculado a una cuota: mismo camino que «Marcar cobrada».
    if (input?.cuotaId) {
      const p = await leerPago(admin, companyId, String(input.cuotaId));
      if (p.contract_id !== contractId) return { ok: false, error: "Esa cuota es de otro contrato." };
      const estado = estadoCuota(p);
      // Segundo clic del mismo cobro: ya está hecho, no se repite.
      if (
        (estado === "cobrada" || estado === "regularizada") &&
        p.cobrada_manual_metodo === v.metodo &&
        p.collected_by_user_id === session.user_id &&
        p.amount_cents === v.importeCents
      ) {
        return { ok: true, repetido: true };
      }
      const err = errorVinculoCuota({ amount_cents: p.amount_cents, estado }, v.importeCents);
      if (err) return { ok: false, error: err };
      const r = await cobrarCuotaNucleo({
        admin,
        companyId,
        usuarioId: session.user_id,
        p,
        metodo: v.metodo,
        ahora,
        fechaCobro: cuando,
        nota: conceptoCobroManual(v.motivo, v.nota),
      });
      if (!r.ok) return { ok: false, error: r.error };
      await admin.from("events").insert({
        company_id: companyId,
        subject_type: "contract",
        subject_id: contractId,
        kind: "contract_payment.manual_collection",
        payload: {
          ...evento,
          contract_payment_id: p.id,
          periodo: p.periodo ?? periodoDeConceptoCuota(p.concept),
          vinculado_a_cuota: true,
          desde: ETIQUETA_ESTADO_CUOTA[r.desde],
          wallet_entry_id: r.walletEntryId,
        },
        actor_user_id: session.user_id,
      });
      revalidar(contractId);
      revalidatePath("/wallet");
      return { ok: true, repetido: false };
    }

    // Suelto: pago del contrato + apunte de cartera.
    const { pago, apunte } = filasCobroManual({
      clave,
      companyId,
      contractId,
      customerId: contrato.customer_id,
      usuarioId: session.user_id,
      cuando,
      importeCents: v.importeCents,
      metodo: v.metodo,
      motivo: v.motivo,
      nota: v.nota,
    });
    const { error: pErr } = await admin.from("contract_payments").insert(pago);
    if (pErr) {
      if ((pErr as { code?: string }).code === "23505") {
        const { data: ya } = await admin
          .from("contract_payments")
          .select("id")
          .eq("id", clave)
          .eq("company_id", companyId)
          .maybeSingle();
        if (ya) return { ok: true, repetido: true };
      }
      throw new Error(pErr.message);
    }
    const { data: we, error: wErr } = await admin.from("wallet_entries").insert(apunte).select("id").single();
    const weId = (we as { id: string } | null)?.id ?? null;
    if (wErr || !weId) {
      await admin.from("contract_payments").delete().eq("id", clave).eq("company_id", companyId);
      throw new Error(`No se pudo registrar el cobro en la cartera (${wErr?.message ?? "sin apunte"}). No se ha guardado nada.`);
    }
    const { error: lErr } = await admin
      .from("contract_payments")
      .update({ wallet_entry_id: weId })
      .eq("id", clave)
      .eq("company_id", companyId);
    if (lErr) console.error("[registrarCobroManual] enlazar apunte:", lErr.message);

    await admin.from("events").insert({
      company_id: companyId,
      subject_type: "contract",
      subject_id: contractId,
      kind: "contract_payment.manual_collection",
      payload: { ...evento, contract_payment_id: clave, vinculado_a_cuota: false, wallet_entry_id: weId },
      actor_user_id: session.user_id,
    });
    revalidar(contractId);
    revalidatePath("/wallet");
    return { ok: true, repetido: false };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * «Registrar cobro de la financiera» (Mario 2026-12-04): lo que la financiera
 * paga a la empresa en un renting. Solo admin de empresa. Queda en el
 * historial de pagos como «Cobrado por financiera» y en la cartera como
 * apunte validado por el importe real; si no coincide con el neto esperado
 * (configuración de la financiera) hace falta motivo. Evento en `events`.
 * Dos clics = uno (registrarCobroFinancieraNucleo). Es el ÚNICO camino: el
 * panel Cartera › Financieras usa esta misma acción.
 */
export async function registrarCobroFinancieraAction(input: {
  contractId: string;
  importeCents: number;
  fecha: string;
  reservaPendiente?: boolean;
  motivoDiferencia?: string | null;
  origen?: "historial_pagos" | "panel_financieras";
}): Promise<{ ok: true; repetido: boolean; aviso: string | null } | { ok: false; error: string }> {
  try {
    const { session, companyId } = await sesionAdmin();
    const { validarCobroFinanciera } = await import("./cobro-financiera");
    const { registrarCobroFinancieraNucleo } = await import("./cobro-financiera-servidor");
    const hoy = madridDateKey(new Date());
    const v = validarCobroFinanciera(input ?? {}, hoy);
    if (!v.ok) return { ok: false, error: v.error };
    const contractId = String(input?.contractId ?? "");
    if (!UUID.test(contractId)) return { ok: false, error: "Contrato no válido" };
    const r = await registrarCobroFinancieraNucleo({
      admin: createAdminClient() as Admin,
      companyId,
      contractId,
      usuarioId: session.user_id,
      importeCents: v.importeCents,
      fecha: v.fecha,
      cuando: instanteCobro(v.fecha, hoy, new Date().toISOString()),
      reservaPendiente: v.reservaPendiente,
      motivoDiferencia: v.motivoDiferencia,
      origen: input?.origen === "panel_financieras" ? "panel_financieras" : "historial_pagos",
    });
    if (!r.ok) return r;
    revalidar(contractId);
    revalidatePath("/wallet/financieras");
    revalidatePath("/wallet");
    return { ok: true, repetido: r.repetido, aviso: r.aviso };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
