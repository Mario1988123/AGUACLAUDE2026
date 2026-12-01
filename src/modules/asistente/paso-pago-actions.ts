"use server";

import { createBankAccountSafeAction, listBankAccounts } from "@/modules/customers/bank-accounts/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import { cuentaDesdeFila } from "./paso-pago-servidor";
import type { CuentaPago } from "./paso-pago";

export type EntradaPaso3 = {
  customerId: string;
  /** El objeto de `entradaCuenta` (paso-pago.ts). */
  cuenta: Record<string, unknown>;
};

export type ResultadoPaso3 =
  | { ok: true; cuenta: CuentaPago | null; totalCuentas: number }
  | { ok: false; error: string };

/**
 * Guarda el paso 3 al pulsar «Siguiente» con la acción de siempre,
 * `createBankAccountSafeAction`: valida el IBAN igual (o ES00 pendiente),
 * comprueba que el cliente es de la empresa, deja la cuenta como principal
 * y desmarca las demás, como al añadir un IBAN desde la ficha.
 *
 * Antes comprueba, con la RLS del usuario, que puede ver al cliente.
 * Devuelve la cuenta principal releída (enmascarada si no es admin).
 */
export async function guardarPaso3AsistenteAction(e: EntradaPaso3): Promise<ResultadoPaso3> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Usuario sin empresa" };
    if (!(await asistenteActivo(createAdminClient(), session.company_id))) {
      return { ok: false, error: "El asistente no está activo en tu empresa" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (await createClient()) as any;
    const { data: cliente, error } = await db
      .from("customers")
      .select("id")
      .eq("id", e.customerId)
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!cliente) return { ok: false, error: "No se encontró el cliente o no tienes acceso a él." };

    const r = await createBankAccountSafeAction({ ...e.cuenta, customer_id: e.customerId, is_primary: true });
    if (!r.ok) return { ok: false, error: r.error };

    // Ya está guardada: si releer falla, no se devuelve error (reintentar la duplicaría).
    const cuentas = await listBankAccounts(e.customerId).catch(() => []);
    const primera = cuentas[0];
    return { ok: true, cuenta: primera ? cuentaDesdeFila(primera) : null, totalCuentas: cuentas.length };
  } catch (err) {
    return { ok: false, error: toActionError(err, "guardarPaso3Asistente") };
  }
}
