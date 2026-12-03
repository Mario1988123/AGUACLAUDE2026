import "server-only";

import { listBankAccounts, type BankAccountRow } from "@/modules/customers/bank-accounts/actions";
import { isPendingIban } from "@/shared/lib/validations/iban-partial";
import { idPropuestaDelRecorrido } from "./paso-tarifas-servidor";
import { ibanEnmascarado, type CuentaPago } from "./paso-pago";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type DatosPaso3 = {
  /** La cuenta principal del cliente (o la primera), o null si no tiene. */
  cuenta: CuentaPago | null;
  /** Cuántas cuentas tiene en total (las demás se ven en la ficha). */
  totalCuentas: number;
  /** `chosen_plan_type` de la propuesta del recorrido (cash/rental/renting/financing). */
  plan: string | null;
};

export function cuentaDesdeFila(b: BankAccountRow): CuentaPago {
  return {
    id: b.id,
    // Nunca el IBAN entero al navegador, tampoco para el admin (M4).
    iban: ibanEnmascarado(b.iban),
    titular: b.account_holder_name,
    banco: b.bank_name,
    pendiente: isPendingIban(b.iban) || !b.is_validated,
  };
}

/**
 * Datos del paso 3: las cuentas del cliente con `listBankAccounts` (la misma
 * lectura que la ficha; enmascara el IBAN si no es admin) y el plan de la
 * propuesta del recorrido, que decide si el IBAN es obligatorio.
 */
export async function leerDatosPaso3(
  db: Db,
  companyId: string,
  customerId: string,
  desde?: string | null,
): Promise<DatosPaso3> {
  const [cuentas, propuestaId] = await Promise.all([
    listBankAccounts(customerId),
    idPropuestaDelRecorrido(db, customerId, desde),
  ]);

  let plan: string | null = null;
  if (propuestaId) {
    const { data, error } = await db
      .from("proposals")
      .select("chosen_plan_type")
      .eq("id", propuestaId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    plan = (data as { chosen_plan_type: string | null } | null)?.chosen_plan_type ?? null;
  }

  // listBankAccounts ya ordena la principal primero.
  const primera = cuentas[0];
  return { cuenta: primera ? cuentaDesdeFila(primera) : null, totalCuentas: cuentas.length, plan };
}
