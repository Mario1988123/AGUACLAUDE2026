import "server-only";

import { listProductsForProposal } from "@/modules/products/actions";
import { getDefaultProposalValidityDays } from "@/modules/config/proposals/actions";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { datosRecorridoCliente } from "./recorrido-datos";
import { pasoDeRecorrido } from "./recorrido";
import { lineasDesdeItems, type LineaTarifa, type ProductoTarifa } from "./paso-tarifas";
import {
  leerDireccionesDeLineas,
  leerMultiDireccion,
  type DatosMultiDireccion,
} from "./direcciones-entrega-servidor";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type PropuestaPaso2 = {
  id: string;
  reference_code: string | null;
  status: string;
  chosen_plan_type: string | null;
  chosen_duration_months: number | null;
  validity_until: string | null;
  notes: string | null;
  lineas: LineaTarifa[];
};

export type DatosPaso2 = {
  productos: ProductoTarifa[];
  /** La propuesta que marca el recorrido, o null si todavía no hay. */
  propuesta: PropuestaPaso2 | null;
  diasValidez: number;
  /** Fase 14: interruptor `multi_direccion` y direcciones de entrega del cliente. */
  multi: DatosMultiDireccion;
};

/** Propuesta del recorrido: la viva sin contrato, la aceptada o la del contrato en curso. */
export async function idPropuestaDelRecorrido(
  db: Db,
  customerId: string,
  desde?: string | null,
): Promise<string | null> {
  const datos = await datosRecorridoCliente(customerId, db, desde);
  if (!datos) return null;
  const p = pasoDeRecorrido(datos);
  if ((p.paso === 2 || p.paso === 3 || p.paso === 4) && p.propuestaId) return p.propuestaId;
  const contratoId = p.paso === 4 || p.paso === 5 || p.paso === "fin" ? p.contratoId : null;
  if (!contratoId) return null;
  const { data, error } = await db
    .from("contracts")
    .select("source_proposal_id")
    .eq("id", contratoId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { source_proposal_id: string | null } | null)?.source_proposal_id ?? null;
}

export async function leerPropuestaPaso2(
  db: Db,
  companyId: string,
  proposalId: string,
  /** Fase 14: leer también la dirección de cada línea (solo con el interruptor). */
  conDirecciones = false,
): Promise<PropuestaPaso2 | null> {
  const { data: p, error } = await db
    .from("proposals")
    .select("id, reference_code, status, chosen_plan_type, chosen_duration_months, validity_until, notes")
    .eq("id", proposalId)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) return null;
  const { data: items, error: errItems } = await db
    .from("proposal_items")
    .select(
      "id, product_id, product_name_snapshot, quantity, unit_price_cash_cents, installation_included, installation_price_cents, maintenance_included, maintenance_until_date, maintenance_indefinido, maintenance_price_cents, maintenance_periodicity_months, deposit_cents, charge_first_payment_now, parent_item_id, pack_role, display_order",
    )
    .eq("proposal_id", proposalId)
    .order("display_order", { ascending: true });
  if (errItems) throw new Error(errItems.message);
  let filas = (items ?? []) as Array<Parameters<typeof lineasDesdeItems>[0][number]>;
  if (conDirecciones) {
    // Lectura aparte: sin la columna (migración sin aplicar) se sigue sin direcciones.
    const dirs = await leerDireccionesDeLineas(db, proposalId);
    if (dirs) filas = filas.map((f) => ({ ...f, installation_address_id: dirs.get(f.id) ?? null }));
  }
  return { ...(p as Omit<PropuestaPaso2, "lineas">), lineas: lineasDesdeItems(filas) };
}

/**
 * Catálogo con precios (la misma lista que la propuesta clásica,
 * `listProductsForProposal`) + categoría de cada producto. Lo usan el paso 2
 * y el alta a distancia (fase 4 de la firma a distancia).
 */
export async function leerCatalogoTarifas(db: Db, companyId: string): Promise<ProductoTarifa[]> {
  const [productos, categorias, filasCat] = await Promise.all([
    listProductsForProposal(),
    db.from("product_categories").select("id, name, sort_order").eq("company_id", companyId),
    fetchAllRows<{ id: string; category_id: string | null }>(
      (desde, hasta) =>
        db
          .from("products")
          .select("id, category_id")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .eq("is_active", true)
          .order("id")
          .range(desde, hasta),
      { label: "asistente paso2 categorias" },
    ),
  ]);
  if (categorias.error) throw new Error(categorias.error.message);

  const cats = new Map(
    ((categorias.data ?? []) as Array<{ id: string; name: string; sort_order: number | null }>).map((c) => [c.id, c]),
  );
  const catDe = new Map(filasCat.map((f) => [f.id, f.category_id]));
  return productos.map((p) => {
    const cid = catDe.get(p.id) ?? null;
    const c = cid ? cats.get(cid) : undefined;
    return {
      ...p,
      category_id: c ? cid : null,
      category_name: c?.name ?? null,
      category_orden: c?.sort_order ?? 0,
    };
  });
}

/**
 * Datos del paso 2: catálogo con precios, la propuesta del recorrido y los
 * días de validez de la empresa.
 */
export async function leerDatosPaso2(
  db: Db,
  companyId: string,
  customerId: string,
  desde?: string | null,
): Promise<DatosPaso2> {
  const [conCategoria, propuestaId, diasValidez, multi] = await Promise.all([
    leerCatalogoTarifas(db, companyId),
    idPropuestaDelRecorrido(db, customerId, desde),
    getDefaultProposalValidityDays().catch(() => 15),
    leerMultiDireccion(db, companyId, customerId),
  ]);

  const propuesta = propuestaId
    ? await leerPropuestaPaso2(db, companyId, propuestaId, multi.multiDireccion)
    : null;
  return { productos: conCategoria, propuesta, diasValidez, multi };
}
