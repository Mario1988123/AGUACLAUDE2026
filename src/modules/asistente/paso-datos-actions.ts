"use server";

import { createCustomerReturningIdAction, updateCustomerSafeAction } from "@/modules/customers/actions";
import { deleteAddressSafeAction, upsertAddressSafeAction } from "@/modules/addresses/actions";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { asistenteActivo } from "./ajustes-servidor";
import type { EntradaDireccion } from "./paso-datos";

export type EntradaPaso1 = {
  /** null = alta directa (fase 5): se crea el cliente con `altaCampos`. */
  customerId: string | null;
  altaCampos: Record<string, string> | null;
  /** Solo lo cambiado; null = nada que actualizar del cliente. */
  patch: Record<string, string> | null;
  /** null = la dirección no ha cambiado desde lo guardado. */
  principal: EntradaDireccion | null;
  fiscal: EntradaDireccion | null;
  /** Fiscal guardada que sobra porque se marcó «La dirección fiscal es la misma». */
  borrarFiscalId: string | null;
};

export type ResultadoPaso1 =
  | { ok: true; customer_id: string; principalId: string | null; fiscalId: string | null }
  | {
      ok: false;
      error: string;
      /** Qué no se pudo guardar, para el titular del aviso. */
      fase: "cliente" | "direccion" | "fiscal";
      /** Si el cliente ya existe (o se acaba de crear), su id: reintentar no lo duplica. */
      customer_id: string | null;
      principalId: string | null;
      fiscalId: string | null;
    };

/**
 * Guarda el paso 1 al pulsar «Siguiente» con las acciones de siempre, en
 * este orden: cliente (`createCustomerReturningIdAction` si es nuevo,
 * `updateCustomerSafeAction` si ya existe), dirección de instalación y
 * fiscal (`upsertAddressSafeAction`) y, si sobra, borrado de la fiscal
 * (`deleteAddressSafeAction`). Cada acción conserva sus comprobaciones
 * (empresa, dedupe, lista blanca, geocodificación, principal única…).
 *
 * Al final devuelve los ids de las direcciones para que reintentar o volver
 * al paso actualice en vez de crear otra fila.
 */
export async function guardarPaso1AsistenteAction(e: EntradaPaso1): Promise<ResultadoPaso1> {
  let companyId: string;
  try {
    const session = await requireSession();
    if (!session.company_id) return fallo("cliente", "Usuario sin empresa", e.customerId);
    // Misma barrera que la ruta: con «Visión apps = Por defecto» no se usa.
    if (!(await asistenteActivo(createAdminClient(), session.company_id))) {
      return fallo("cliente", "El asistente no está activo en tu empresa", e.customerId);
    }
    companyId = session.company_id;
  } catch (err) {
    return fallo("cliente", toActionError(err), e.customerId);
  }

  let customerId = e.customerId;
  if (!customerId) {
    if (!e.altaCampos) return fallo("cliente", "Faltan los datos del cliente", null);
    const fd = new FormData();
    for (const [k, v] of Object.entries(e.altaCampos)) fd.set(k, v);
    const r = await createCustomerReturningIdAction(fd);
    if (!r.ok) return fallo("cliente", r.error, null);
    customerId = r.customer_id;
  } else if (e.patch) {
    const r = await updateCustomerSafeAction(customerId, e.patch);
    if (!r.ok) return fallo("cliente", r.error, customerId);
  }

  if (e.principal) {
    const r = await upsertAddressSafeAction({ ...e.principal, customer_id: customerId, is_primary: true });
    if (!r.ok) return { ...(await idsDirecciones(companyId, customerId)), ok: false, fase: "direccion", error: r.error, customer_id: customerId };
  }
  if (e.fiscal) {
    const r = await upsertAddressSafeAction({ ...e.fiscal, customer_id: customerId, kind: "fiscal", is_primary: false });
    if (!r.ok) return { ...(await idsDirecciones(companyId, customerId)), ok: false, fase: "fiscal", error: r.error, customer_id: customerId };
  }
  if (e.borrarFiscalId) {
    const r = await deleteAddressSafeAction(e.borrarFiscalId);
    if (!r.ok) return { ...(await idsDirecciones(companyId, customerId)), ok: false, fase: "fiscal", error: r.error, customer_id: customerId };
  }

  return { ok: true, customer_id: customerId, ...(await idsDirecciones(companyId, customerId)) };
}

function fallo(fase: "cliente" | "direccion" | "fiscal", error: string, customerId: string | null): ResultadoPaso1 {
  return { ok: false, fase, error, customer_id: customerId, principalId: null, fiscalId: null };
}

/**
 * Ids de la principal y de la fiscal tras guardar. Admin client filtrado por
 * empresa: las acciones de dirección también escriben con admin y la RLS por
 * ámbito podría no enseñar aún la fila recién creada. El cliente ya se ha
 * comprobado de la empresa en las acciones anteriores.
 */
async function idsDirecciones(
  companyId: string,
  customerId: string,
): Promise<{ principalId: string | null; fiscalId: string | null }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data } = await admin
      .from("addresses")
      .select("id, kind, is_primary")
      .eq("company_id", companyId)
      .eq("customer_id", customerId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    const lista = (data ?? []) as Array<{ id: string; kind: string; is_primary: boolean }>;
    const principal = lista.find((d) => d.is_primary) ?? null;
    const fiscal = lista.find((d) => d.kind === "fiscal" && !d.is_primary) ?? null;
    return { principalId: principal?.id ?? null, fiscalId: fiscal?.id ?? null };
  } catch {
    return { principalId: null, fiscalId: null };
  }
}
