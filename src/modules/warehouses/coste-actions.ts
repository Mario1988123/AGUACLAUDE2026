"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { isProductEditor, PRODUCTS_NOT_EDITOR_ERROR } from "@/modules/products/permissions";

/** Tope de cordura: 100.000 € por unidad. Por encima es casi seguro un error de tecleo. */
const COSTE_MAXIMO_CENTS = 10_000_000;

/**
 * Pone el coste unitario (céntimos, sin IVA) de un producto de la empresa.
 * Lo usan el aviso «productos con stock sin coste» de /almacenes y la
 * ventana «¿Añadir stock?» del alta. Solo el editor de productos (admin).
 *
 * `soloSiVacio`: no pisa un coste que ya exista (para el alta).
 */
export async function ponerCosteProductoSafeAction(input: {
  product_id: string;
  coste_cents: number;
  soloSiVacio?: boolean;
}): Promise<{ ok: true; guardado: boolean } | { ok: false; error: string }> {
  try {
    const session = await requireSession();
    if (!session.company_id) throw new Error("Sin empresa");
    if (!isProductEditor(session)) throw new Error(PRODUCTS_NOT_EDITOR_ERROR);
    const cents = Math.round(Number(input.coste_cents));
    if (!Number.isFinite(cents) || cents <= 0) {
      throw new Error("El coste tiene que ser mayor que 0");
    }
    if (cents > COSTE_MAXIMO_CENTS) {
      throw new Error("El coste parece demasiado alto. Revisa la cifra.");
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: previo } = await admin
      .from("products")
      .select("cost_cents")
      .eq("id", input.product_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    const anterior: number | null = previo?.cost_cents ?? null;
    let q = admin
      .from("products")
      .update({ cost_cents: cents })
      .eq("id", input.product_id)
      // SEGURIDAD: el admin client salta RLS → solo productos de tu empresa.
      .eq("company_id", session.company_id);
    if (input.soloSiVacio) q = q.or("cost_cents.is.null,cost_cents.eq.0");
    const { data, error } = await q.select("id");
    if (error) throw error;
    const guardado = Array.isArray(data) && data.length > 0;
    if (!guardado && !input.soloSiVacio) throw new Error("Producto no encontrado");
    if (guardado) {
      // Mismo rastro que el lector de proformas (change_kind 'cost').
      const { error: histErr } = await admin.from("product_price_history").insert({
        company_id: session.company_id,
        product_id: input.product_id,
        changed_by: session.user_id,
        change_kind: "cost",
        previous_cents: anterior,
        new_cents: cents,
        reason: input.soloSiVacio ? "Coste al crear el producto" : "Coste puesto desde Almacenes",
      });
      if (histErr) console.error("[coste] histórico:", histErr.message);
    }
    revalidatePath("/almacenes");
    revalidatePath(`/productos/${input.product_id}`);
    return { ok: true, guardado };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
