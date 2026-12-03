/**
 * «La furgoneta del técnico», con UNA sola regla para todo (auditoría
 * 2026-12-03 M5): almacén `vehicle` de la empresa, asignado al usuario,
 * activo (`is_active`) y sin borrar; si tiene varias, la más antigua
 * (created_at y, en empate, id: orden estable).
 *
 * La usan el origen de stock de la instalación (parte clásico y nuevo), el
 * descuento de stock al cerrar, la carga sugerida y las descargas.
 * Sin "use server": son funciones de servidor que reciben el cliente admin.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type FurgonetaTecnico = { id: string; name: string; assigned_user_id: string };

/**
 * Furgoneta del primer usuario de la lista que tenga una. [decide] En las
 * descargas el orden es: el técnico asignado a la orden y, si no tiene, quien
 * cierra el parte. null si ninguno tiene o falla la lectura.
 */
export async function furgonetaFilaDeTecnico(
  admin: Admin,
  companyId: string,
  usuarios: Array<string | null | undefined>,
): Promise<FurgonetaTecnico | null> {
  const ids = Array.from(new Set(usuarios.filter((u): u is string => !!u)));
  if (ids.length === 0) return null;
  const { data, error } = await admin
    .from("warehouses")
    .select("id, name, assigned_user_id, created_at")
    .eq("company_id", companyId)
    .eq("kind", "vehicle")
    .eq("is_active", true)
    .is("deleted_at", null)
    .in("assigned_user_id", ids)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) return null;
  const filas = (data ?? []) as FurgonetaTecnico[];
  for (const u of ids) {
    const f = filas.find((x) => x.assigned_user_id === u);
    if (f) return f;
  }
  return null;
}

/** Id de la furgoneta (misma regla que `furgonetaFilaDeTecnico`). */
export async function furgonetaDeTecnico(
  admin: Admin,
  companyId: string,
  usuarios: Array<string | null | undefined>,
): Promise<string | null> {
  return (await furgonetaFilaDeTecnico(admin, companyId, usuarios))?.id ?? null;
}
