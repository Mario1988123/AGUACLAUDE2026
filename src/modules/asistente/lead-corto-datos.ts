import "server-only";

import { ORIGIN_LABEL } from "@/modules/leads/schemas";
import { nombreVisibleLead, type ResumenLead } from "./lead-corto";

/**
 * Resumen de un lead para la pantalla corta del asistente. Se lee con el
 * cliente del usuario (RLS): si su ámbito no le deja ver el lead, devuelve
 * null igual que la ficha clásica. El company_id es una segunda barrera.
 */
export async function leerResumenLead(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  companyId: string,
  leadId: string,
): Promise<ResumenLead | null> {
  const { data, error } = await supabase
    .from("leads")
    .select(
      "id, party_kind, legal_name, trade_name, first_name, last_name, email, phone_primary, origin, origen_id, notes, status, converted_to_customer_id",
    )
    .eq("id", leadId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error || !data) return null;

  let origen = ORIGIN_LABEL[data.origin as keyof typeof ORIGIN_LABEL] ?? String(data.origin ?? "");
  if (data.origen_id) {
    const { data: propio } = await supabase
      .from("lead_origenes")
      .select("nombre")
      .eq("id", data.origen_id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (propio?.nombre) origen = propio.nombre as string;
  }

  return {
    id: data.id,
    nombre: nombreVisibleLead(data),
    telefono: data.phone_primary ?? null,
    email: data.email ?? null,
    origen,
    nota: data.notes ?? null,
    estado: data.status,
    clienteId: data.converted_to_customer_id ?? null,
  };
}
