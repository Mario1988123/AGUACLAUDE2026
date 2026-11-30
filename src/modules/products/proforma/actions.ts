"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { isProductEditor, PRODUCTS_NOT_EDITOR_ERROR } from "@/modules/products/permissions";
import {
  casarLineasConProductos,
  type Casamiento,
  type LineaProforma,
  type ProductoCasable,
} from "./parser";

/** Tope de líneas por proforma (protege el servidor de un PDF disparatado). */
const MAX_LINEAS = 400;
/** Coste unitario máximo admitido: 100.000 € (en céntimos). */
const MAX_COSTE_CENTS = 10_000_000;

export interface ProductoSelector {
  id: string;
  nombre: string;
  referencia: string | null;
  costeCents: number | null;
}

async function cargarProductos(companyId: string): Promise<ProductoCasable[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  return fetchAllRows<ProductoCasable>(
    (from, to) =>
      admin
        .from("products")
        .select("id, name, internal_reference, supplier_reference, manufacturer_model, cost_cents")
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .order("name")
        .order("id")
        .range(from, to),
    { label: "proforma productos" },
  );
}

/**
 * Propone un producto de la empresa para cada línea leída del PDF y devuelve
 * la lista de productos para el selector manual.
 */
export async function casarProformaAction(
  lineas: Array<Pick<LineaProforma, "referencia" | "descripcion" | "texto">>,
): Promise<
  | { ok: true; casamientos: Casamiento[]; productos: ProductoSelector[] }
  | { ok: false; error: string }
> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!isProductEditor(session)) return { ok: false, error: PRODUCTS_NOT_EDITOR_ERROR };
    if (!Array.isArray(lineas)) return { ok: false, error: "Datos no válidos" };
    if (lineas.length > MAX_LINEAS) {
      return { ok: false, error: `La proforma tiene demasiadas líneas (máx. ${MAX_LINEAS})` };
    }
    const limpias = lineas.map((l) => ({
      referencia: typeof l?.referencia === "string" ? l.referencia.slice(0, 60) : null,
      descripcion: typeof l?.descripcion === "string" ? l.descripcion.slice(0, 300) : "",
      texto: typeof l?.texto === "string" ? l.texto.slice(0, 400) : "",
    }));

    const productos = await cargarProductos(session.company_id);
    return {
      ok: true,
      casamientos: casarLineasConProductos(limpias, productos),
      productos: productos.map((p) => ({
        id: p.id,
        nombre: p.name,
        referencia: p.internal_reference ?? p.supplier_reference ?? p.manufacturer_model ?? null,
        costeCents: p.cost_cents,
      })),
    };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/**
 * Guarda el coste unitario (céntimos, SIN IVA) de los productos elegidos y lo
 * deja en el histórico de precios (change_kind = 'cost').
 */
export async function guardarCostesProformaAction(input: {
  nombreArchivo: string;
  items: Array<{ productoId: string; costeCents: number }>;
}): Promise<{ ok: true; guardados: number } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    if (!isProductEditor(session)) return { ok: false, error: PRODUCTS_NOT_EDITOR_ERROR };

    const items = Array.isArray(input?.items) ? input.items : [];
    if (items.length === 0) return { ok: false, error: "No hay ninguna línea marcada" };
    if (items.length > MAX_LINEAS) return { ok: false, error: "Demasiadas líneas" };

    // Un producto repetido en la proforma: se queda el último valor.
    const porProducto = new Map<string, number>();
    for (const it of items) {
      if (typeof it?.productoId !== "string" || !/^[0-9a-f-]{36}$/i.test(it.productoId)) {
        return { ok: false, error: "Hay una línea sin producto válido" };
      }
      const c = it.costeCents;
      if (!Number.isInteger(c) || c <= 0 || c > MAX_COSTE_CENTS) {
        return { ok: false, error: "Hay un coste no válido (tiene que ser mayor que 0 y menor de 100.000 €)" };
      }
      porProducto.set(it.productoId, c);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    // SEGURIDAD: el admin client salta RLS → solo productos de la empresa.
    const ids = Array.from(porProducto.keys());
    const { data: propios, error: selErr } = await admin
      .from("products")
      .select("id, cost_cents")
      .eq("company_id", session.company_id)
      .is("deleted_at", null)
      .in("id", ids);
    if (selErr) throw selErr;
    const previos = new Map(
      ((propios ?? []) as Array<{ id: string; cost_cents: number | null }>).map((p) => [p.id, p.cost_cents]),
    );
    if (previos.size !== ids.length) {
      return { ok: false, error: "Algún producto no es de tu empresa o se ha borrado" };
    }

    const motivo = `Proforma ${String(input?.nombreArchivo ?? "").slice(0, 120)}`.trim();
    let guardados = 0;
    for (const [id, coste] of porProducto) {
      const anterior = previos.get(id) ?? null;
      if (anterior === coste) continue;
      const { error: updErr } = await admin
        .from("products")
        .update({ cost_cents: coste })
        .eq("id", id)
        .eq("company_id", session.company_id);
      if (updErr) throw updErr;
      guardados++;
      const { error: histErr } = await admin.from("product_price_history").insert({
        company_id: session.company_id,
        product_id: id,
        changed_by: session.user_id,
        change_kind: "cost",
        previous_cents: anterior,
        new_cents: coste,
        reason: motivo,
      });
      if (histErr) console.error("[proforma] histórico de coste:", histErr.message);
    }

    revalidatePath("/productos");
    revalidatePath("/almacenes");
    return { ok: true, guardados };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
