import "server-only";

/**
 * IBAN del lead (Mario 2026-12-04). Los comerciales lo apuntaban en las notas;
 * ahora tiene su sitio en `lead_datos_bancarios` (1 fila por lead), con el
 * MISMO criterio que `customer_bank_accounts`:
 *  · RLS solo admin de empresa / superadmin; la app lee y escribe con cliente
 *    admin y filtro de empresa explícito.
 *  · Al navegador sale siempre enmascarado (4 + 4); el IBAN entero solo con
 *    `revelarIbanLeadAction` (admin), que deja rastro en el registro de
 *    acciones sensibles.
 *  · Al convertir el lead en cliente pasa a la cuenta bancaria del cliente y
 *    se borra del lead.
 * Tolerante a la migración 20261204130000 sin aplicar: se comporta como «sin
 * IBAN» y no rompe el alta ni la edición del lead.
 */
import { validateIBAN } from "@/shared/lib/validations/spanish";
import { ibanVisible } from "@/modules/asistente/paso-pago";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export function tablaIbanLeadNoExiste(msg: string | undefined): boolean {
  return /lead_datos_bancarios|does not exist|schema cache|Could not find/i.test(msg ?? "");
}

export function normalizarIban(v: string | null | undefined): string {
  return (v ?? "").replace(/[\s.-]/g, "").toUpperCase();
}

/** IBAN completo del lead (solo servidor) o null. */
export async function leerIbanLead(admin: Admin, companyId: string, leadId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("lead_datos_bancarios")
    .select("iban")
    .eq("company_id", companyId)
    .eq("lead_id", leadId)
    .maybeSingle();
  if (error) {
    if (tablaIbanLeadNoExiste(error.message)) return null;
    throw new Error(`lead_datos_bancarios: ${error.message}`);
  }
  return (data as { iban: string | null } | null)?.iban ?? null;
}

/** Lo que ve la pantalla: disponible = migración aplicada; nunca el IBAN entero. */
export async function ibanLeadParaPantalla(
  admin: Admin,
  companyId: string,
  leadId: string,
): Promise<{ disponible: boolean; enmascarado: string | null }> {
  const { data, error } = await admin
    .from("lead_datos_bancarios")
    .select("iban")
    .eq("company_id", companyId)
    .eq("lead_id", leadId)
    .maybeSingle();
  if (error) {
    if (tablaIbanLeadNoExiste(error.message)) return { disponible: false, enmascarado: null };
    throw new Error(`lead_datos_bancarios: ${error.message}`);
  }
  const iban = (data as { iban: string | null } | null)?.iban ?? null;
  return { disponible: true, enmascarado: iban ? ibanVisible(iban, false) : null };
}

/**
 * Guarda (o sustituye) el IBAN del lead. Lanza si no es válido. Devuelve false
 * si la migración aún no está aplicada (no se guarda, pero no rompe).
 */
export async function guardarIbanLead(
  admin: Admin,
  p: { companyId: string; leadId: string; iban: string; userId: string | null },
): Promise<boolean> {
  const iban = normalizarIban(p.iban);
  if (!validateIBAN(iban)) throw new Error("IBAN no válido");
  const { error } = await admin.from("lead_datos_bancarios").upsert(
    {
      lead_id: p.leadId,
      company_id: p.companyId,
      iban,
      created_by: p.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "lead_id" },
  );
  if (error) {
    if (tablaIbanLeadNoExiste(error.message)) return false;
    throw new Error(`No se pudo guardar el IBAN: ${error.message}`);
  }
  return true;
}

export async function borrarIbanLead(admin: Admin, companyId: string, leadId: string): Promise<void> {
  const { error } = await admin
    .from("lead_datos_bancarios")
    .delete()
    .eq("company_id", companyId)
    .eq("lead_id", leadId);
  if (error && !tablaIbanLeadNoExiste(error.message)) {
    throw new Error(`lead_datos_bancarios: ${error.message}`);
  }
}

/**
 * Conversión lead → cliente: el IBAN del lead pasa a `customer_bank_accounts`
 * (principal si el cliente no tiene otra; no se duplica si ya está) y se borra
 * del lead. Nunca lanza: la conversión no puede fallar por esto.
 */
export async function pasarIbanLeadACliente(
  admin: Admin,
  p: { companyId: string; leadId: string; customerId: string; userId: string | null; titular: string | null },
): Promise<"pasado" | "sin_iban" | "ya_estaba" | "fallido"> {
  try {
    const iban = await leerIbanLead(admin, p.companyId, p.leadId);
    if (!iban) return "sin_iban";
    const { data: cuentas, error: eC } = await admin
      .from("customer_bank_accounts")
      .select("id, iban")
      .eq("company_id", p.companyId)
      .eq("customer_id", p.customerId)
      .is("deleted_at", null);
    if (eC) throw new Error(eC.message);
    const lista = (cuentas ?? []) as Array<{ id: string; iban: string }>;
    if (lista.some((c) => normalizarIban(c.iban) === iban)) {
      await borrarIbanLead(admin, p.companyId, p.leadId);
      return "ya_estaba";
    }
    const { error: eI } = await admin.from("customer_bank_accounts").insert({
      company_id: p.companyId,
      customer_id: p.customerId,
      account_holder_name: p.titular,
      iban,
      is_primary: lista.length === 0,
      is_validated: validateIBAN(iban),
      created_by: p.userId,
    });
    if (eI) throw new Error(eI.message);
    await borrarIbanLead(admin, p.companyId, p.leadId);
    return "pasado";
  } catch (e) {
    console.error("[iban-lead] conversión", p.leadId, e instanceof Error ? e.message : e);
    return "fallido";
  }
}
