import "server-only";
import {
  direccionDeLineas,
  elegirDireccionInstalacion,
  ordenarDirecciones,
  type DireccionLite,
  type LineaConDireccion,
} from "./direccion-instalacion";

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
 * Dirección por defecto de la instalación de un contrato: la que sale de sus
 * líneas (`contract_items.installation_address_id`, auditoría 2026-12-03 I1:
 * todas en B → B; varias → la más repetida, empate → la de la primera línea)
 * si es del cliente y de la empresa; si no, la principal del cliente. null
 * solo si el cliente no tiene ninguna.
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
  // direccionesDelCliente filtra por empresa y cliente: una dirección de línea
  // que no esté aquí (ajena o borrada) se ignora y manda la principal.
  const direcciones = await direccionesDelCliente(admin, p.companyId, p.customerId ?? c?.customer_id ?? null);

  let lineas: LineaConDireccion[] = [];
  const { data: filas, error: lErr } = await admin
    .from("contract_items")
    .select("installation_address_id, display_order")
    .eq("contract_id", p.contractId)
    .eq("company_id", p.companyId);
  if (lErr) console.error("[direccionPorDefectoDeContrato] líneas:", lErr.message);
  else lineas = (filas ?? []) as LineaConDireccion[];

  const principal = direcciones[0]?.id ?? null;
  const validas = new Set(direcciones.map((d) => d.id));
  // Las direcciones de línea que ya no son del cliente cuentan como la principal.
  const deLineas = direccionDeLineas(
    lineas.map((l) => ({
      ...l,
      installation_address_id:
        l.installation_address_id && validas.has(l.installation_address_id) ? l.installation_address_id : null,
    })),
    principal,
  );
  return elegirDireccionInstalacion({
    direccionContratoId: deLineas,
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
