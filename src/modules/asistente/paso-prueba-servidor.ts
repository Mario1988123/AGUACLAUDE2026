import "server-only";

import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { listAddresses } from "@/modules/addresses/actions";
import { getFreeTrialsConfigParaAlta } from "@/modules/config/free-trials/actions";
import { DEFAULT_FREE_TRIAL_DURATION_DAYS } from "@/modules/config/free-trials/defaults";
import { ROL_PRUEBA_GRATUITA, productosParaPrueba } from "@/modules/free-trials/productos-prueba";
import { nombreVisibleLead } from "./lead-corto";
import { direccionDePrueba, type DireccionPrueba, type DuenoPrueba, type ProductoPrueba } from "./paso-prueba";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type DatosPrueba = {
  dueno: DuenoPrueba;
  direcciones: DireccionPrueba[];
  productos: ProductoPrueba[];
  /** false = la empresa aún no ha marcado ningún producto: salen todos. */
  hayMarcados: boolean;
  duracionDias: number;
  condiciones: string;
};

/**
 * Lo mismo que carga la página clásica `/pruebas-gratuitas/nueva`:
 * - el lead o el cliente con la RLS del usuario (si no lo ve, null);
 * - sus direcciones (`listAddresses`);
 * - los productos activos filtrados por la marca «Disponible en prueba
 *   gratuita» (`productosParaPrueba`, admin client por empresa, igual);
 * - duración y condiciones por defecto (`getFreeTrialsConfigParaAlta`, con
 *   el mismo respaldo).
 * Sin instaladores: en el asistente nadie asigna instalador ni fecha.
 */
export async function leerDatosPrueba(
  db: Db,
  admin: Db,
  companyId: string,
  dueno: { tipo: "lead" | "customer"; id: string },
): Promise<DatosPrueba | null> {
  const { data: fila, error } = await db
    .from(dueno.tipo === "customer" ? "customers" : "leads")
    .select("id, party_kind, legal_name, trade_name, first_name, last_name")
    .eq("id", dueno.id)
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error || !fila) return null;

  // C3 (2026-12-04): productos activos de la empresa paginados y solo con
  // lo que pinta el paso (antes listProducts: un select cortado a 1000 y con
  // planes y stock que aquí no hacen falta).
  type FilaProducto = { id: string; name: string; main_image_url: string | null; category_id: string | null };
  const [productos, direcciones, config, marcadosRes] = await Promise.all([
    fetchAllRows<FilaProducto>(
      (from, to) =>
        admin
          .from("products")
          .select("id, name, main_image_url, category_id")
          .eq("company_id", companyId)
          .eq("is_active", true)
          .is("deleted_at", null)
          .order("name")
          .order("id")
          .range(from, to),
      { label: "asistente-prueba-productos" },
    ),
    listAddresses(dueno.tipo === "customer" ? { customer_id: dueno.id } : { lead_id: dueno.id }).catch(() => []),
    getFreeTrialsConfigParaAlta().catch(() => ({
      duration_days: DEFAULT_FREE_TRIAL_DURATION_DAYS,
      conditions_text: "",
    })),
    fetchAllRows<{ id: string }>(
      (from, to) =>
        admin
          .from("products")
          .select("id")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .contains("roles", [ROL_PRUEBA_GRATUITA])
          .order("id")
          .range(from, to),
      { label: "asistente-prueba-marcados" },
    ),
  ]);

  const marcados = new Set(marcadosRes.map((r) => r.id));
  const { productos: dePrueba, hayMarcados } = productosParaPrueba(productos, marcados);
  const idsCategoria = [...new Set(dePrueba.map((p) => p.category_id).filter((x): x is string => !!x))];
  const categorias = new Map<string, string>();
  for (let i = 0; i < idsCategoria.length; i += 200) {
    const { data } = await admin
      .from("product_categories")
      .select("id, name")
      .eq("company_id", companyId)
      .in("id", idsCategoria.slice(i, i + 200));
    for (const c of (data ?? []) as Array<{ id: string; name: string }>) categorias.set(c.id, c.name);
  }

  return {
    dueno: { tipo: dueno.tipo, id: dueno.id, nombre: nombreVisibleLead(fila) || (dueno.tipo === "customer" ? "Cliente" : "Lead") },
    direcciones: direcciones.map(direccionDePrueba),
    productos: dePrueba.map((p) => ({
      id: p.id,
      nombre: p.name,
      categoria: (p.category_id && categorias.get(p.category_id)) || null,
      foto: p.main_image_url ?? null,
    })),
    hayMarcados,
    duracionDias: config.duration_days,
    condiciones: config.conditions_text,
  };
}
