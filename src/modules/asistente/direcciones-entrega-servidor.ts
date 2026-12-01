import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { multiDireccionDeEmpresa } from "./ajustes-servidor";
import { direccionesEntrega, type DireccionEntrega, type FilaDireccionEntrega } from "./direcciones-entrega";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type DatosMultiDireccion = {
  /** Interruptor `multi_direccion` (falla cerrado a false). */
  multiDireccion: boolean;
  /** Direcciones de entrega del cliente; vacía con el interruptor apagado. */
  direcciones: DireccionEntrega[];
};

export const SIN_MULTI_DIRECCION: DatosMultiDireccion = { multiDireccion: false, direcciones: [] };

/**
 * Interruptor + direcciones de entrega del cliente (con la RLS del usuario).
 * Con el interruptor apagado no lee nada más. Ante cualquier error, apagado.
 */
export async function leerMultiDireccion(db: Db, companyId: string, customerId: string): Promise<DatosMultiDireccion> {
  try {
    if (!(await multiDireccionDeEmpresa(createAdminClient(), companyId))) return SIN_MULTI_DIRECCION;
    const { data, error } = await db
      .from("addresses")
      .select("id, kind, label, is_primary, street, street_number, city")
      .eq("customer_id", customerId)
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[multi-direccion] direcciones:", error.message);
      return SIN_MULTI_DIRECCION;
    }
    return { multiDireccion: true, direcciones: direccionesEntrega((data ?? []) as FilaDireccionEntrega[]) };
  } catch {
    return SIN_MULTI_DIRECCION;
  }
}

/**
 * Dirección de cada línea de la propuesta (proposal_items.installation_address_id),
 * en una lectura aparte: si la migración no está aplicada, devuelve null y el
 * paso sigue como siempre. Solo se llama con el interruptor encendido.
 */
export async function leerDireccionesDeLineas(db: Db, proposalId: string): Promise<Map<string, string | null> | null> {
  try {
    const { data, error } = await db
      .from("proposal_items")
      .select("id, installation_address_id")
      .eq("proposal_id", proposalId);
    if (error) return null;
    return new Map(
      ((data ?? []) as Array<{ id: string; installation_address_id: string | null }>).map((f) => [
        f.id,
        f.installation_address_id,
      ]),
    );
  } catch {
    return null;
  }
}
