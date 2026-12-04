"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { liberarReservaSchema } from "./financier-payments-logica";
import { desgloseFinanciera, type DesgloseFinanciera } from "@/modules/contracts/cobro-financiera";
import { puedeGestionarImpagos } from "@/modules/contracts/cuotas-historial-servidor";

function primerError(e: { issues: Array<{ message: string }> }): string {
  return e.issues[0]?.message ?? "Datos no válidos";
}

export interface FinancierPaymentRow {
  contract_id: string;
  contract_reference: string | null;
  contract_signed_at: string | null;
  customer_name: string;
  financier_id: string | null;
  financier_name: string;
  financier_kind: "renting_strict" | "financing" | null;
  expected_payment_cents: number | null;
  expected_reserve_cents: number | null;
  payment_state: "pending" | "paid_customer" | "paid_financier" | "reserve_pending";
  financier_paid_at: string | null;
  financier_paid_amount_cents: number | null;
  /** Capital, intereses, reserva y neto esperado con la configuración de la financiera. */
  desglose: DesgloseFinanciera;
  firmado: boolean;
}

async function ensureAdminOrLevel2() {
  const session = await requireSession();
  const allowed =
    session.is_superadmin ||
    session.roles.includes("company_admin") ||
    session.roles.includes("commercial_director") ||
    session.roles.includes("technical_director");
  return { session, allowed };
}

/** Lista de contratos renting con financiera asignada y estado de pago
 *  abierto (pending / reserve_pending). Para el dashboard "Pagos
 *  financieras" del módulo Wallet. */
export async function listFinancierPaymentsPending(): Promise<FinancierPaymentRow[]> {
  const { session, allowed } = await ensureAdminOrLevel2();
  if (!allowed) return [];
  if (!session.company_id) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = (await createClient()) as any;

  const FULL =
    "id, reference_code, signed_at, customer_id, customer_snapshot, financier_id, financier_payment_cents, financier_reserve_cents, payment_state, financier_paid_at, financier_paid_amount_cents, monthly_cents, duration_months, financier_term_months, financier_coefficient, financier_residual_cents";
  const res = await supabase
    .from("contracts")
    .select(FULL)
    .eq("company_id", session.company_id)
    .is("deleted_at", null)
    .not("financier_id", "is", null)
    .in("payment_state", ["pending", "reserve_pending"])
    .order("signed_at", { ascending: false })
    .limit(200);
  if (
    res.error &&
    /financier_|payment_state|schema cache|Could not find/i.test(
      res.error.message ?? "",
    )
  ) {
    // Si los campos aún no están migrados, devolvemos lista vacía.
    console.warn("[listFinancierPaymentsPending]", res.error.message);
    return [];
  }
  if (res.error) throw res.error;
  const rows = (res.data ?? []) as Array<{
    id: string;
    reference_code: string | null;
    signed_at: string | null;
    customer_id: string | null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    customer_snapshot: any;
    financier_id: string | null;
    financier_payment_cents: number | null;
    financier_reserve_cents: number | null;
    payment_state: FinancierPaymentRow["payment_state"];
    financier_paid_at: string | null;
    financier_paid_amount_cents: number | null;
    monthly_cents: number | null;
    duration_months: number | null;
    financier_term_months: number | null;
    financier_coefficient: number | string | null;
    financier_residual_cents: number | null;
  }>;
  if (rows.length === 0) return [];

  // Configuración de las financieras (nombre, tipo, reserva, coeficientes).
  const finIds = Array.from(
    new Set(rows.map((r) => r.financier_id).filter((v): v is string => !!v)),
  );
  const { cargarConfigFinancieras } = await import("@/modules/contracts/cobro-financiera-servidor");
  const finMap = await cargarConfigFinancieras(createAdminClient(), session.company_id, finIds);

  return rows.map((r) => {
    const cust = r.customer_snapshot as
      | {
          legal_name?: string | null;
          trade_name?: string | null;
          first_name?: string | null;
          last_name?: string | null;
        }
      | null;
    const name =
      cust?.trade_name ||
      cust?.legal_name ||
      `${cust?.first_name ?? ""} ${cust?.last_name ?? ""}`.trim() ||
      "Cliente";
    const fin = r.financier_id ? finMap.get(r.financier_id) ?? null : null;
    return {
      contract_id: r.id,
      contract_reference: r.reference_code,
      contract_signed_at: r.signed_at,
      customer_name: name,
      financier_id: r.financier_id,
      financier_name: fin?.nombre ?? "Sin financiera",
      financier_kind:
        (fin?.kind as "renting_strict" | "financing" | null) ?? null,
      expected_payment_cents: r.financier_payment_cents,
      expected_reserve_cents: r.financier_reserve_cents,
      payment_state: r.payment_state,
      financier_paid_at: r.financier_paid_at,
      financier_paid_amount_cents: r.financier_paid_amount_cents,
      desglose: desgloseFinanciera(r, fin),
      firmado: !!r.signed_at,
    };
  });
}

/*
 * Confirmar el pago de la financiera: ya NO hay acción propia aquí (Mario
 * 2026-12-04). El panel usa la misma que el historial de pagos
 * (registrarCobroFinancieraAction → registrarCobroFinancieraNucleo): neto
 * esperado con la configuración, motivo si no cuadra, apunte de cartera
 * validado y dos clics = uno. Así no se puede registrar por dos caminos.
 */

/** Cuando finalmente entra la reserva retenida: el contrato pasa a
 *  «paid_financier», se suma al cobrado y se crea su apunte de cartera
 *  validado. Solo la administración (los cobros que registra nacen
 *  validados). */
export async function confirmReserveReleaseAction(input: {
  contract_id: string;
  paid_at: string;
  paid_amount_cents: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!puedeGestionarImpagos(session)) {
      return { ok: false, error: "Solo la administración de la empresa registra cobros de la financiera" };
    }
    // M7: importe entero y positivo, fecha y contrato válidos.
    const v = liberarReservaSchema.safeParse(input);
    if (!v.success) return { ok: false, error: primerError(v.error) };
    const { liberarReservaFinancieraNucleo } = await import("@/modules/contracts/cobro-financiera-servidor");
    const r = await liberarReservaFinancieraNucleo({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      admin: createAdminClient() as any,
      companyId: session.company_id,
      contractId: v.data.contract_id,
      usuarioId: session.user_id,
      importeCents: v.data.paid_amount_cents,
      cuando: new Date(v.data.paid_at).toISOString(),
    });
    if (!r.ok) return r;
    revalidatePath("/wallet/financieras");
    revalidatePath("/wallet");
    revalidatePath(`/contratos/${v.data.contract_id}`);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: toActionError(err) };
  }
}
