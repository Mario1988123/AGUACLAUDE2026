"use server";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import {
  filtroOrBusqueda,
  limpiarBusqueda,
  LIMITE_BUSQUEDA,
  MIN_CARACTERES,
  ordenarResultados,
} from "./buscar-productos-logica";
import { ROL_PRUEBA_GRATUITA } from "@/modules/free-trials/productos-prueba";

/**
 * Buscador de productos en servidor (C3, 2026-12-04). Sustituye a los
 * desplegables que cargaban el catálogo entero (y perdían productos a partir
 * de las 1000 filas de PostgREST).
 *
 *  · SIEMPRE de la empresa de la sesión (admin client + company_id), solo
 *    activos y sin deleted_at.
 *  · Busca en nombre, referencia interna, referencia de proveedor y los dos
 *    códigos de barras (`barcode` y `barcode_ean13`).
 *  · `plan` (opcional): solo productos con un plan activo de esa modalidad
 *    (y duración en renting, si se da), como hace el formulario de propuestas.
 *  · `sinVariantes`: fuera las variantes de gama (en propuestas se vende la
 *    gama; decisión de Mario 12-11).
 */

export interface ProductoEncontrado {
  id: string;
  nombre: string;
  referencia: string | null;
  refProveedor: string | null;
  codigoBarras: string | null;
}

export interface FiltrosBusquedaProducto {
  q: string;
  plan?: { tipo: "cash" | "rental" | "renting"; duracion?: number | null } | null;
  sinVariantes?: boolean;
  /** Ids que no hay que devolver (p. ej. ya elegidos). */
  excluir?: string[];
  /**
   * Solo los marcados «Disponible en prueba gratuita»; si la empresa aún no
   * ha marcado ninguno, todos (misma regla que `productosParaPrueba`).
   */
  soloPruebaGratuita?: boolean;
}

const TIPOS_PLAN = new Set(["cash", "rental", "renting"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Fila = {
  id: string;
  name: string;
  internal_reference: string | null;
  supplier_reference: string | null;
  barcode: string | null;
  barcode_ean13: string | null;
};

export async function buscarProductosAction(
  filtros: FiltrosBusquedaProducto,
): Promise<{ ok: true; productos: ProductoEncontrado[] } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: true, productos: [] };
    const limpio = limpiarBusqueda(filtros?.q);
    if (limpio.length < MIN_CARACTERES) return { ok: true, productos: [] };

    const plan =
      filtros?.plan && TIPOS_PLAN.has(filtros.plan.tipo)
        ? {
            tipo: filtros.plan.tipo,
            duracion:
              typeof filtros.plan.duracion === "number" && Number.isFinite(filtros.plan.duracion)
                ? filtros.plan.duracion
                : null,
          }
        : null;
    const excluir = new Set(
      (Array.isArray(filtros?.excluir) ? filtros.excluir : []).filter(
        (x): x is string => typeof x === "string" && UUID.test(x),
      ),
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    let soloMarcados = false;
    if (filtros?.soloPruebaGratuita === true) {
      const { count, error: eMarc } = await admin
        .from("products")
        .select("id", { count: "exact", head: true })
        .eq("company_id", session.company_id)
        .is("deleted_at", null)
        .contains("roles", [ROL_PRUEBA_GRATUITA]);
      if (eMarc) throw new Error(eMarc.message);
      soloMarcados = (count ?? 0) > 0;
    }
    // Con filtro de plan se piden más candidatos: algunos caerán al cruzar.
    const candidatos = plan ? 80 : LIMITE_BUSQUEDA + excluir.size;
    const consulta = (conGama: boolean) => {
      let q = admin
        .from("products")
        .select("id, name, internal_reference, supplier_reference, barcode, barcode_ean13")
        .eq("company_id", session.company_id)
        .eq("is_active", true)
        .is("deleted_at", null)
        .or(filtroOrBusqueda(limpio));
      if (conGama) q = q.is("gama_id", null);
      if (soloMarcados) q = q.contains("roles", [ROL_PRUEBA_GRATUITA]);
      return q.order("name").limit(candidatos);
    };
    let res = await consulta(Boolean(filtros?.sinVariantes));
    // Sin la migración del modelo de equipo no hay gama_id: no hay variantes.
    if (res.error && filtros?.sinVariantes && /gama_id/i.test(res.error.message ?? "")) {
      res = await consulta(false);
    }
    if (res.error) throw new Error(res.error.message);
    let filas = ((res.data ?? []) as Fila[]).filter((f) => !excluir.has(f.id));

    if (plan && filas.length > 0) {
      let qp = admin
        .from("product_pricing_plans")
        .select("product_id")
        .in(
          "product_id",
          filas.map((f) => f.id),
        )
        .eq("plan_type", plan.tipo)
        .eq("is_active", true);
      if (plan.duracion != null && plan.tipo === "renting") qp = qp.eq("duration_months", plan.duracion);
      const { data: planes, error: ePlanes } = await qp.limit(1000);
      if (ePlanes) throw new Error(ePlanes.message);
      const conPlan = new Set(((planes ?? []) as Array<{ product_id: string }>).map((p) => p.product_id));
      filas = filas.filter((f) => conPlan.has(f.id));
    }

    const productos = ordenarResultados(
      filas.map((f) => ({
        id: f.id,
        nombre: f.name,
        referencia: f.internal_reference,
        refProveedor: f.supplier_reference,
        codigoBarras: f.barcode_ean13 || f.barcode || null,
      })),
      limpio,
    ).slice(0, LIMITE_BUSQUEDA);
    return { ok: true, productos };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
