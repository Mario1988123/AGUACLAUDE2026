/**
 * Mantenimiento por máquina: lecturas y escrituras en BD, todas tolerantes a
 * que la migración 20261202130000 no esté aplicada (devuelven null / no
 * escriben, y todo sigue por el camino de siempre).
 */
import {
  caminoMantenimiento,
  columnasMaquina,
  condicionesDeLinea,
  type CaminoMantenimiento,
  type CondicionesMant,
  type LineaContratoMant,
} from "./logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export interface LineaMantContrato extends LineaContratoMant {
  id: string;
  display_order: number | null;
}

const COLS_LINEA =
  "id, display_order, maintenance_included, maintenance_periodicity_months, maintenance_months_included, maintenance_until_date, maintenance_price_cents";

/** Líneas del contrato con sus condiciones. Null si la columna no existe o falla la lectura. */
export async function leerLineasMantContrato(db: Db, contractId: string): Promise<LineaMantContrato[] | null> {
  try {
    const { data, error } = await db
      .from("contract_items")
      .select(COLS_LINEA)
      .eq("contract_id", contractId)
      .order("display_order");
    if (error) return null;
    return (data ?? []) as LineaMantContrato[];
  } catch {
    return null;
  }
}

/**
 * Camino del contrato para programar visitas. Sin la columna (migración sin
 * aplicar) → el de siempre. Ante un fallo de lectura de otro tipo →
 * «desconocido»: quien programa no crea nada en esa pasada (mejor que
 * crear la serie por contrato en un contrato por máquina y duplicar).
 */
export async function caminoDeContrato(
  db: Db,
  contractId: string,
): Promise<CaminoMantenimiento | "desconocido"> {
  try {
    const { data, error } = await db
      .from("contract_items")
      .select("maintenance_included")
      .eq("contract_id", contractId);
    if (error) {
      const msg = `${(error as { code?: string }).code ?? ""} ${(error as { message?: string }).message ?? ""}`;
      return /42703|does not exist|schema cache|Could not find/i.test(msg) ? "por_contrato" : "desconocido";
    }
    return caminoMantenimiento((data ?? []) as LineaContratoMant[]);
  } catch {
    return "desconocido";
  }
}

/** Condiciones por línea para la ficha del contrato (null = contrato de siempre). */
export async function condicionesDeLineasContrato(
  db: Db,
  contractId: string,
): Promise<Map<string, CondicionesMant> | null> {
  const lineas = await leerLineasMantContrato(db, contractId);
  if (caminoMantenimiento(lineas) !== "por_maquina" || !lineas) return null;
  const out = new Map<string, CondicionesMant>();
  for (const l of lineas) {
    const c = condicionesDeLinea(l);
    if (c) out.set(l.id, c);
  }
  return out;
}

/**
 * Al instalar: copia a cada máquina creada las condiciones de su línea del
 * contrato (enlazadas por display_order, como installation_items ↔
 * contract_items). Solo en contratos «por máquina». Fail-soft: un fallo aquí
 * no tumba la instalación (la programación usa la línea como respaldo).
 */
export async function copiarCondicionesAMaquinas(
  admin: Db,
  opts: {
    companyId: string;
    contractId: string;
    maquinas: Array<{ displayOrder: number | null; equipoIds: string[] }>;
  },
): Promise<number> {
  const lineas = await leerLineasMantContrato(admin, opts.contractId);
  if (caminoMantenimiento(lineas) !== "por_maquina" || !lineas) return 0;
  const porOrden = new Map<number, LineaMantContrato>();
  for (const l of lineas) if (l.display_order != null) porOrden.set(l.display_order, l);
  let n = 0;
  for (const m of opts.maquinas) {
    if (m.displayOrder == null || m.equipoIds.length === 0) continue;
    const linea = porOrden.get(m.displayOrder);
    const c = condicionesDeLinea(linea);
    if (!linea || !c) continue;
    const { error } = await admin
      .from("customer_equipment")
      .update(columnasMaquina(linea.id, c))
      .eq("company_id", opts.companyId)
      .in("id", m.equipoIds);
    if (error) {
      console.error("[mant-por-maquina] condiciones a la máquina:", error.message);
      continue;
    }
    n += m.equipoIds.length;
  }
  return n;
}

/**
 * Condiciones por máquina para la ficha del cliente: las de la máquina o,
 * si no las tiene, las de su línea. Mapa vacío sin migración.
 */
export async function cargarCondicionesMaquinas(
  db: Db,
  equipoIds: string[],
): Promise<Map<string, CondicionesMant>> {
  const out = new Map<string, CondicionesMant>();
  if (equipoIds.length === 0) return out;
  try {
    const { data, error } = await db
      .from("customer_equipment")
      .select(
        "id, contract_item_id, mant_incluido_contrato, mant_periodicidad_meses, mant_meses_incluidos, mant_hasta, mant_precio_contrato_cents",
      )
      .in("id", equipoIds);
    if (error) return out;
    const filas = (data ?? []) as Array<{
      id: string;
      contract_item_id: string | null;
      mant_incluido_contrato: boolean | null;
      mant_periodicidad_meses: number | null;
      mant_meses_incluidos: number | null;
      mant_hasta: string | null;
      mant_precio_contrato_cents: number | null;
    }>;
    for (const f of filas) {
      if (f.mant_incluido_contrato === true || f.mant_incluido_contrato === false) {
        out.set(f.id, {
          incluido: f.mant_incluido_contrato,
          periodicidadMeses: f.mant_periodicidad_meses,
          mesesIncluidos: f.mant_meses_incluidos,
          hasta: f.mant_hasta,
          precioCents: f.mant_precio_contrato_cents,
        });
      }
    }
  } catch {
    /* sin migración: nada */
  }
  return out;
}
