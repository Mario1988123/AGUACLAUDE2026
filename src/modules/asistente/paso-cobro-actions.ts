"use server";

import { collectContractPaymentSafeAction } from "@/modules/contracts/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import { METODOS_COBRO, type EntradaCobro } from "./paso-cobro";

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
