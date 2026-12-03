"use server";

import { collectContractPaymentSafeAction } from "@/modules/contracts/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { puedeDomiciliarEnAsistente } from "@/shared/lib/auth/role-scope";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import { METODOS_COBRO, type EntradaCobro } from "./paso-cobro";
import { TEXTO_SIN_GOCARDLESS } from "./domiciliacion";
import { gocardlessActivo } from "./domiciliacion-servidor";
import {
  MENSAJE_PAGO_CAMBIADO,
  contarCargosGcVivos,
  filasTocadas,
  motivoBloqueoCobroManual,
} from "@/modules/gocardless/guardas-doble-cobro";

export type ResultadoCobro = { ok: true } | { ok: false; error: string };

/**
 * Registra el pago inicial de un concepto con la acción de siempre,
 * `collectContractPaymentSafeAction`, y la misma entrada que el clásico:
 * cobro y wallet («Mi caja») quedan igual que desde la ficha del contrato.
 *
 * Antes comprueba, con la RLS del usuario, que ve el contrato, que es del
 * cliente del recorrido y que el pago es de ese contrato. Solo métodos que
 * la acción admite hoy (la domiciliación no está disponible: paso-cobro.ts).
 */
export async function cobrarPagoInicialAsistenteAction(e: {
  customerId: string;
  contractId: string;
  paymentId: string;
  entrada: EntradaCobro;
}): Promise<ResultadoCobro> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    if (!(await asistenteActivo(createAdminClient(), session.company_id))) {
      return { ok: false, error: "El asistente no está activo en tu empresa" };
    }

    const { when, method, notes } = e.entrada;
    if (when !== "now" && when !== "on_installation") return { ok: false, error: "Momento de cobro no válido" };
    if (method !== undefined && !METODOS_COBRO.includes(method)) {
      return { ok: false, error: "Forma de pago no válida" };
    }
    if (when === "now" && !method) return { ok: false, error: "Falta la forma de pago" };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data: contrato, error: errC } = await db
      .from("contracts")
      .select("id, customer_id, signed_at")
      .eq("id", e.contractId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (errC) return { ok: false, error: errC.message };
    const c = contrato as { customer_id: string | null; signed_at: string | null } | null;
    if (!c || c.customer_id !== e.customerId) {
      return { ok: false, error: "No se encontró el contrato de este cliente o no tienes acceso a él." };
    }
    if (!c.signed_at) return { ok: false, error: "El contrato todavía no está firmado." };

    const { data: pago, error: errP } = await db
      .from("contract_payments")
      .select("id, contract_id")
      .eq("id", e.paymentId)
      .maybeSingle();
    if (errP) return { ok: false, error: errP.message };
    if (!pago || (pago as { contract_id: string }).contract_id !== e.contractId) {
      return { ok: false, error: "Ese pago no es de este contrato." };
    }

    const input: { when: "now" | "on_installation"; method?: "cash" | "card" | "bizum" | "transfer"; notes?: string } = {
      when,
    };
    if (method) input.method = method;
    if (notes !== undefined) input.notes = notes;
    return await collectContractPaymentSafeAction(e.paymentId, input);
  } catch (err) {
    return { ok: false, error: toActionError(err, "cobrarPagoInicialAsistente") };
  }
}

/** Momentos que son pago inicial (lo periódico va por la facturación). */
const MOMENTOS_INICIALES = new Set(["on_signature", "on_installation"]);

/**
 * Marca un pago inicial como domiciliado (GoCardless): `method =
 * 'direct_debit'`, sigue `pending` y con su `moment`. No cobra nada: el cargo
 * lo lanza administración a mano con el botón de la ficha del contrato.
 *
 * - Solo si la empresa tiene GoCardless activo.
 * - Cualquier modalidad (alquiler, contado…): respuesta 3 de Mario.
 * - Mismas comprobaciones de acceso que `cobrarPagoInicialAsistenteAction`.
 * - Update condicional (pendiente y fuera de remesa) comprobando filas; si
 *   no toca ninguna, «recarga».
 * - El apunte de wallet vivo y pendiente del pago pasa al mismo método.
 * - [decide] NO toca `contracts.payment_method_recurring`: solo lo usa el
 *   mandato SEPA de la remesa en XML, que no se usa, y no tiene sentido en
 *   un contado; además hoy solo lo cambia admin o dirección.
 */
export async function domiciliarPagoInicialAsistenteAction(e: {
  customerId: string;
  contractId: string;
  paymentId: string;
}): Promise<ResultadoCobro> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    if (!puedeDomiciliarEnAsistente(session)) {
      return { ok: false, error: "Solo el comercial, la administración o la dirección pueden domiciliar el pago." };
    }
    const admin = createAdminClient();
    if (!(await asistenteActivo(admin, session.company_id))) {
      return { ok: false, error: "El asistente no está activo en tu empresa" };
    }
    if (!(await gocardlessActivo(admin, session.company_id))) return { ok: false, error: TEXTO_SIN_GOCARDLESS };

    // Acceso con la RLS del usuario: ve el contrato, es del cliente y el pago es suyo.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data: contrato, error: errC } = await db
      .from("contracts")
      .select("id, customer_id, signed_at, status")
      .eq("id", e.contractId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (errC) return { ok: false, error: errC.message };
    const c = contrato as { customer_id: string | null; signed_at: string | null; status: string } | null;
    if (!c || c.customer_id !== e.customerId) {
      return { ok: false, error: "No se encontró el contrato de este cliente o no tienes acceso a él." };
    }
    if (!c.signed_at) return { ok: false, error: "El contrato todavía no está firmado." };
    if (c.status === "cancelled") return { ok: false, error: "El contrato está cancelado." };

    const { data: pago, error: errP } = await db
      .from("contract_payments")
      .select("id, contract_id, status, moment, method, amount_cents, sepa_batch_id")
      .eq("id", e.paymentId)
      .maybeSingle();
    if (errP) return { ok: false, error: errP.message };
    const p = pago as {
      contract_id: string;
      status: string;
      moment: string | null;
      method: string;
      amount_cents: number;
      sepa_batch_id: string | null;
    } | null;
    if (!p || p.contract_id !== e.contractId) return { ok: false, error: "Ese pago no es de este contrato." };
    if (p.method === "direct_debit" && p.status === "pending") return { ok: true }; // ya estaba
    if (p.status !== "pending") return { ok: false, error: "Ese pago ya no está pendiente." };
    if (!p.moment || !MOMENTOS_INICIALES.has(p.moment)) return { ok: false, error: "Solo se domicilia el pago inicial." };
    if (p.amount_cents <= 0) return { ok: false, error: "Un pago sin importe no se domicilia." };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = admin as any;
    const bloqueo = motivoBloqueoCobroManual(p, await contarCargosGcVivos(a, session.company_id, e.paymentId));
    if (bloqueo) return { ok: false, error: bloqueo };

    const tocadas = filasTocadas(
      await a
        .from("contract_payments")
        .update({ method: "direct_debit" })
        .eq("id", e.paymentId)
        .eq("company_id", session.company_id)
        .eq("status", "pending")
        .is("sepa_batch_id", null)
        .select("id"),
    );
    if (tocadas === 0) return { ok: false, error: MENSAJE_PAGO_CAMBIADO };

    const { findLiveWalletEntryForPayment } = await import("@/modules/wallet/entry-for-payment");
    const apunte = await findLiveWalletEntryForPayment(a, session.company_id, e.paymentId);
    if (apunte) {
      const { error: errW } = await a
        .from("wallet_entries")
        .update({ method: "direct_debit" })
        .eq("id", apunte)
        .eq("company_id", session.company_id)
        .eq("status", "pending");
      if (errW) console.error("[domiciliarPagoInicial] apunte de wallet:", errW.message);
    }

    await a.from("events").insert({
      company_id: session.company_id,
      subject_type: "contract",
      subject_id: e.contractId,
      kind: "contract_payment.domiciliado",
      payload: { payment_id: e.paymentId, method_anterior: p.method, circuito: "gocardless" },
      actor_user_id: session.user_id,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toActionError(err, "domiciliarPagoInicialAsistente") };
  }
}
