import "server-only";

import { ORIGIN_LABEL } from "@/modules/leads/schemas";
import type { ClientePaso1, ContextoCliente, DireccionGuardada } from "./paso-datos";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

const CAMPOS_DIRECCION =
  "id, kind, label, is_primary, contact_name, contact_phone, street_type, street, street_number, portal, floor, door, postal_code, city, province, latitude, longitude, notes, created_at";

/**
 * Lee el cliente y sus direcciones para el paso 1 con el cliente de Supabase
 * del USUARIO (RLS): si su ámbito no le deja ver el cliente, devuelve null y
 * la página enseña el aviso. El company_id es una segunda barrera.
 *
 * Direcciones: la principal (o la más reciente, como la pre-firma) y una
 * fiscal aparte si la hay; el resto solo se cuenta.
 */
export async function leerClientePaso1(
  db: Db,
  companyId: string,
  customerId: string,
): Promise<ClientePaso1 | null> {
  const { data: c, error } = await db
    .from("customers")
    .select(
      "id, party_kind, is_autonomo, legal_name, trade_name, first_name, last_name, email, phone_primary, phone_secondary, tax_id, notes",
    )
    .eq("id", customerId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!c) return null;

  const { data: dirs, error: errDirs } = await db
    .from("addresses")
    .select(CAMPOS_DIRECCION)
    .eq("customer_id", customerId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (errDirs) throw new Error(errDirs.message);
  const lista = (dirs ?? []) as DireccionGuardada[];

  // Mismo criterio que getContractPreSignReadiness: la principal o la más reciente.
  const principal = lista.find((d) => d.is_primary) ?? lista[0] ?? null;
  const fiscal = lista.find((d) => d.kind === "fiscal" && d.id !== principal?.id) ?? null;
  const otras = lista.filter((d) => d.id !== principal?.id && d.id !== fiscal?.id).length;

  return {
    id: c.id,
    party_kind: c.party_kind,
    is_autonomo: Boolean(c.is_autonomo),
    legal_name: c.legal_name,
    trade_name: c.trade_name,
    first_name: c.first_name,
    last_name: c.last_name,
    email: c.email,
    phone_primary: c.phone_primary,
    phone_secondary: c.phone_secondary,
    tax_id: c.tax_id,
    notes: c.notes,
    principal: principal ? sinFecha(principal) : null,
    fiscal: fiscal ? sinFecha(fiscal) : null,
    otrasDirecciones: otras,
  };
}

function sinFecha(d: DireccionGuardada & { created_at?: string }): DireccionGuardada {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { created_at, ...resto } = d;
  return resto;
}

/**
 * Origen (el del lead del que viene; un alta directa no tiene) y comercial
 * asignado. Solo lectura. El lead se lee con el admin client filtrado por
 * empresa porque la RLS de leads puede ocultar un lead ya convertido; solo se
 * llama después de que el usuario haya podido ver el cliente.
 */
export async function leerContextoCliente(
  db: Db,
  admin: Db,
  companyId: string,
  customerId: string,
): Promise<ContextoCliente> {
  const { data: c } = await db
    .from("customers")
    .select("source_lead_id, assigned_user_id")
    .eq("id", customerId)
    .eq("company_id", companyId)
    .maybeSingle();
  let origen: string | null = null;
  let comercial: string | null = null;
  const vieneDeLead = Boolean(c?.source_lead_id);
  if (c?.source_lead_id) {
    const { data: lead } = await admin
      .from("leads")
      .select("origin, origen_id")
      .eq("id", c.source_lead_id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (lead) {
      origen = ORIGIN_LABEL[lead.origin as keyof typeof ORIGIN_LABEL] ?? (lead.origin ? String(lead.origin) : null);
      if (lead.origen_id) {
        const { data: propio } = await admin
          .from("lead_origenes")
          .select("nombre")
          .eq("id", lead.origen_id)
          .eq("company_id", companyId)
          .maybeSingle();
        if (propio?.nombre) origen = propio.nombre as string;
      }
    }
  }
  if (c?.assigned_user_id) {
    const { data: prof } = await db
      .from("user_profiles")
      .select("full_name")
      .eq("user_id", c.assigned_user_id)
      .maybeSingle();
    comercial = (prof?.full_name as string | null) ?? null;
  }
  return { origen, comercial, vieneDeLead };
}
