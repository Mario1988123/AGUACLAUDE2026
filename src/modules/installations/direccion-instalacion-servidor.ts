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
  const { data: contrato } = await admin
    .from("contracts")
    .select("installation_address_id, customer_id")
    .eq("id", p.contractId)
    .eq("company_id", p.companyId)
    .maybeSingle();
  const c = contrato as { installation_address_id: string | null; customer_id: string | null } | null;
  const direcciones = await direccionesDelCliente(admin, p.companyId, p.customerId ?? c?.customer_id ?? null);
  return elegirDireccionInstalacion({
    direccionContratoId: c?.installation_address_id ?? null,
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
