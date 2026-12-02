import "server-only";
import { elegirDireccionInstalacion, ordenarDirecciones, type DireccionLite } from "./direccion-instalacion";

const COLS =
  "id, is_primary, street, street_number, floor, door, postal_code, city, label, created_at";

/** Direcciones vivas del cliente, principal primero. Filtra por empresa. */
export async function direccionesDelCliente(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
  customerId: string | null,
): Promise<DireccionLite[]> {
  if (!customerId) return [];
  const { data, error } = await admin
    .from("addresses")
    .select(COLS)
    .eq("company_id", companyId)
    .eq("customer_id", customerId)
    .is("deleted_at", null);
  if (error) {
    console.error("[direccionesDelCliente]", error.message);
    return [];
  }
  return ordenarDirecciones((data ?? []) as DireccionLite[]);
}

/**
 * Dirección por defecto de la instalación de un contrato: la del contrato o
 * la principal del cliente. null solo si el cliente no tiene ninguna.
 */
export async function direccionPorDefectoDeContrato(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  p: { companyId: string; contractId: string; customerId: string | null },
): Promise<string | null> {
  // OJO: `contracts` NO tiene installation_address_id (comprobado en
  // producción el 2026-12-02; solo proposal_items, contract_items y
  // free_trials). Pedirla hacía fallar la consulta en silencio y, sin
  // cliente, la instalación nacía sin dirección. Se lee solo el cliente.
  const { data: contrato, error } = await admin
    .from("contracts")
    .select("customer_id")
    .eq("id", p.contractId)
    .eq("company_id", p.companyId)
    .maybeSingle();
  if (error) console.error("[direccionPorDefectoDeContrato]", error.message);
  const c = contrato as { customer_id: string | null } | null;
  const direcciones = await direccionesDelCliente(admin, p.companyId, p.customerId ?? c?.customer_id ?? null);
  return elegirDireccionInstalacion({
    direccionContratoId: null,
    direcciones,
  });
}

/**
 * Respaldo de solo lectura para instalaciones antiguas sin `address_id`
 * (no se migran datos): la principal del cliente. Devuelve la fila completa.
 */
export async function direccionRespaldoDeCliente(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  companyId: string,
  customerId: string | null,
): Promise<string | null> {
  const dirs = await direccionesDelCliente(admin, companyId, customerId);
  return dirs[0]?.id ?? null;
}
