/**
 * Vendedor de una venta (2026-11-30, Mario): toda venta va a un comercial, a
 * un admin o a «Oficina» (venta sin un origen concreto).
 *
 *   - contracts.assigned_user_id  → el vendedor (comercial o admin).
 *   - contracts.venta_oficina     → Oficina (con assigned_user_id NULL).
 *
 * Al registrar la venta (firma, post-firma, reconcile) se llama a
 * `resolverVendedorVenta`: si el contrato no tiene ni vendedor ni Oficina, se
 * le asigna su creador SOLO si es comercial (sales_rep) o admin de la empresa
 * con el rol vivo; si lo creó un técnico, un TMK, un director o soporte, la
 * venta queda sin vendedor y /equipo lo avisa para que el admin la asigne.
 *
 * Tolerante a que la migración 20261130120000_venta_oficina aún no esté
 * aplicada (deploy y migración no son atómicos): sin la columna, se trabaja
 * como antes y venta_oficina se da por false.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

const FALTA_COLUMNA = /venta_oficina|column .* does not exist|schema cache/i;

export interface VendedorVenta {
  sales_user_id: string | null;
  venta_oficina: boolean;
}

export async function resolverVendedorVenta(
  admin: Admin,
  contractId: string,
  companyId: string,
): Promise<VendedorVenta> {
  let { data, error } = await admin
    .from("contracts")
    .select("assigned_user_id, created_by, venta_oficina")
    .eq("id", contractId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (error && FALTA_COLUMNA.test(error.message ?? "")) {
    const r = await admin
      .from("contracts")
      .select("assigned_user_id, created_by")
      .eq("id", contractId)
      .eq("company_id", companyId)
      .maybeSingle();
    data = r.data;
    error = r.error;
  }
  if (error || !data) {
    if (error) console.error("[vendedor-venta] leer contrato:", error.message);
    return { sales_user_id: null, venta_oficina: false };
  }
  const c = data as {
    assigned_user_id: string | null;
    created_by: string | null;
    venta_oficina?: boolean | null;
  };
  if (c.assigned_user_id) return { sales_user_id: c.assigned_user_id, venta_oficina: false };
  if (c.venta_oficina) return { sales_user_id: null, venta_oficina: true };
  if (c.created_by && (await esVendedorValido(admin, c.created_by, companyId))) {
    // Sin vendedor ni Oficina: la venta es de quien creó el contrato.
    const { error: upErr } = await admin
      .from("contracts")
      .update({ assigned_user_id: c.created_by, assigned_at: new Date().toISOString() })
      .eq("id", contractId)
      .eq("company_id", companyId)
      .is("assigned_user_id", null);
    if (upErr) console.error("[vendedor-venta] asignar creador:", upErr.message);
    return { sales_user_id: c.created_by, venta_oficina: false };
  }
  return { sales_user_id: null, venta_oficina: false };
}

/** Roles que pueden ser vendedor de una venta. */
export const ROLES_VENDEDOR = ["sales_rep", "company_admin"] as const;

/**
 * ¿Tiene `userId` un rol de vendedor vivo (sales_rep o company_admin) en la
 * empresa? Si la lectura falla, devuelve false: mejor una venta sin vendedor
 * (que sale avisada) que asignada a quien no toca.
 */
export async function esVendedorValido(
  admin: Admin,
  userId: string,
  companyId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("user_roles")
    .select("user_id")
    .eq("user_id", userId)
    .eq("company_id", companyId)
    .in("role_key", ROLES_VENDEDOR as unknown as string[])
    .is("revoked_at", null)
    .limit(1);
  if (error) {
    console.error("[vendedor-venta] leer roles:", error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

/** 23505 = clave duplicada: otra llamada ya registró esa línea (índice único). */
function esDuplicado(e: { code?: string; message?: string } | null): boolean {
  return !!e && (e.code === "23505" || /duplicate key/i.test(e.message ?? ""));
}

/**
 * Inserta filas de sales_records con `venta_oficina`. Si la columna aún no
 * existe, reintenta sin ella. Devuelve el error final (o null).
 */
export async function insertarRegistrosVenta(
  admin: Admin,
  filasEntrada: Array<Record<string, unknown>>,
): Promise<{ message: string } | null> {
  // IDEMPOTENTE (2026-11-30): markContractSigned y post-sign registraban la
  // misma línea dos veces (C-2026-0005 de Infinity quedó con la venta doble).
  // Se descartan las líneas de contrato que ya tienen su registro de venta.
  const itemIds = filasEntrada
    .map((f) => f.contract_item_id)
    .filter((x): x is string => typeof x === "string");
  let filas = filasEntrada;
  if (itemIds.length > 0) {
    const { data: ya, error: yaErr } = await admin
      .from("sales_records")
      .select("contract_item_id")
      .in("contract_item_id", itemIds);
    if (yaErr) return yaErr;
    const hechas = new Set(
      ((ya ?? []) as Array<{ contract_item_id: string | null }>).map((r) => r.contract_item_id),
    );
    filas = filasEntrada.filter(
      (f) => typeof f.contract_item_id !== "string" || !hechas.has(f.contract_item_id),
    );
  }
  // Contratos sin líneas (contract_item_id NULL): el índice único no los
  // cubre; si ya hay un registro de ese contrato sin línea, no se repite.
  const contratosSinLinea = Array.from(
    new Set(
      filas
        .filter((f) => typeof f.contract_item_id !== "string" && typeof f.contract_id === "string")
        .map((f) => f.contract_id as string),
    ),
  );
  if (contratosSinLinea.length > 0) {
    const { data: ya, error: yaErr } = await admin
      .from("sales_records")
      .select("contract_id")
      .in("contract_id", contratosSinLinea)
      .is("contract_item_id", null);
    if (yaErr) return yaErr;
    const hechos = new Set(((ya ?? []) as Array<{ contract_id: string }>).map((r) => r.contract_id));
    filas = filas.filter(
      (f) => typeof f.contract_item_id === "string" || !hechos.has(f.contract_id as string),
    );
  }
  if (filas.length === 0) return null;
  const { error } = await admin.from("sales_records").insert(filas);
  if (!error || esDuplicado(error)) return null;
  if (FALTA_COLUMNA.test(error.message ?? "")) {
    const sinColumna = filas.map((f) => {
      const copia = { ...f };
      delete copia.venta_oficina;
      return copia;
    });
    const r = await admin.from("sales_records").insert(sinColumna);
    return r.error && !esDuplicado(r.error) ? r.error : null;
  }
  return error;
}
