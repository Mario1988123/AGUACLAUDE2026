import "server-only";

import { listProducts } from "@/modules/products/actions";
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

  const [productos, direcciones, config, marcadosRes] = await Promise.all([
    listProducts({ active_only: true }).catch(() => []),
    listAddresses(dueno.tipo === "customer" ? { customer_id: dueno.id } : { lead_id: dueno.id }).catch(() => []),
    getFreeTrialsConfigParaAlta().catch(() => ({
      duration_days: DEFAULT_FREE_TRIAL_DURATION_DAYS,
      conditions_text: "",
    })),
    admin
      .from("products")
      .select("id")
      .eq("company_id", companyId)
      .is("deleted_at", null)
      .contains("roles", [ROL_PRUEBA_GRATUITA]),
  ]);

  const marcados = new Set(((marcadosRes?.data ?? []) as Array<{ id: string }>).map((r) => r.id));
  const { productos: dePrueba, hayMarcados } = productosParaPrueba(productos, marcados);

  return {
    dueno: { tipo: dueno.tipo, id: dueno.id, nombre: nombreVisibleLead(fila) || (dueno.tipo === "customer" ? "Cliente" : "Lead") },
    direcciones: direcciones.map(direccionDePrueba),
    productos: dePrueba.map((p) => ({
      id: p.id,
      nombre: p.name,
      categoria: p.category_name ?? null,
      foto: p.main_image_url ?? null,
    })),
    hayMarcados,
    duracionDias: config.duration_days,
    condiciones: config.conditions_text,
  };
}
