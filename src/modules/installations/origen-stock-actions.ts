"use server";

/**
 * «¿De dónde lo has cogido?» (respuesta 3 de Mario, 2026-12-02). Lectura para
 * el parte: qué equipos de la instalación no tiene el técnico en su
 * furgoneta (o en el almacén puesto a mano) y qué otros almacenes de la
 * empresa tienen. El descuento real lo hace el cierre
 * (`decrementStockForInstallation` con los orígenes elegidos).
 *
 * Del resto de almacenes el técnico solo ve «hay / no hay», como en Mi
 * furgoneta; de su furgoneta, las unidades.
 */

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { assertInstallationAssignee } from "./ownership";
import { almacenPrincipal, faltasEnPrincipal } from "@/modules/warehouses/origen-stock";
import { idsConVariantes, variantesDeGamas } from "@/modules/warehouses/stock-variantes-servidor";
import { stockConVariantes } from "@/modules/warehouses/stock-variantes";

export type OpcionOrigen = { id: string; nombre: string; esFurgoneta: boolean; hay: boolean };
export type FaltaStock = {
  product_id: string;
  nombre: string;
  necesita: number;
  hay: number;
  opciones: OpcionOrigen[];
};
export type StockCierre =
  | {
      ok: true;
      principal: { id: string; nombre: string; esFurgoneta: boolean } | null;
      faltas: FaltaStock[];
    }
  | { ok: false; error: string };

export async function stockParaCierreAction(installationId: string): Promise<StockCierre> {
  try {
    const session = await requireSession();
    if (!session.company_id) return { ok: false, error: "Sin empresa" };
    await assertInstallationAssignee(installationId, session);
    const companyId = session.company_id;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    const { data: inst } = await admin
      .from("installations")
      .select("id, kind, source_warehouse_id, installer_user_id")
      .eq("id", installationId)
      .eq("company_id", companyId)
      .maybeSingle();
    const i = inst as {
      kind: string;
      source_warehouse_id: string | null;
      installer_user_id: string | null;
    } | null;
    if (!i || i.kind !== "normal") return { ok: true, principal: null, faltas: [] };

    const [itemsRes, whRes] = await Promise.all([
      admin
        .from("installation_items")
        .select("product_id, quantity")
        .eq("installation_id", installationId),
      admin
        .from("warehouses")
        .select("id, name, kind, assigned_user_id")
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .neq("kind", "external_supplier")
        .order("name"),
    ]);
    const items = (itemsRes.data ?? []) as Array<{ product_id: string; quantity: number }>;
    if (items.length === 0) return { ok: true, principal: null, faltas: [] };
    const almacenes = (whRes.data ?? []) as Array<{
      id: string;
      name: string;
      kind: string;
      assigned_user_id: string | null;
    }>;
    // Furgoneta del técnico con la regla única (activa, sin borrar, la más
    // antigua; auditoría 2026-12-03 M5). Misma llamada en el parte nuevo.
    const { furgonetaDeTecnico } = await import("@/modules/warehouses/furgoneta-tecnico");
    const furgonetaId = await furgonetaDeTecnico(admin, companyId, [i.installer_user_id]);
    const principalId = almacenPrincipal({
      sourceWarehouseId: i.source_warehouse_id,
      furgonetaTecnicoId: furgonetaId,
    });
    const principal = principalId ? almacenes.find((w) => w.id === principalId) : undefined;

    const productIds = Array.from(new Set(items.map((x) => x.product_id).filter(Boolean)));
    // Stock de la gama guardado en su única variante con stock (I4): cuenta
    // igual que en el descuento del cierre (`decrementarConVariantes`).
    const variantesDe = await variantesDeGamas(admin, companyId, productIds);
    const { data: stock } = await admin
      .from("warehouse_stock")
      .select("warehouse_id, product_id, quantity")
      .eq("company_id", companyId)
      .eq("state", "new")
      .in("product_id", idsConVariantes(productIds, variantesDe))
      .gt("quantity", 0);
    const crudo = new Map<string, Record<string, number>>();
    for (const r of (stock ?? []) as Array<{ warehouse_id: string; product_id: string; quantity: number }>) {
      const m = crudo.get(r.warehouse_id) ?? {};
      m[r.product_id] = (m[r.product_id] ?? 0) + Number(r.quantity);
      crudo.set(r.warehouse_id, m);
    }
    const porAlmacen = new Map<string, Record<string, number>>();
    for (const [wid, m] of crudo) porAlmacen.set(wid, stockConVariantes(m, variantesDe, productIds));

    const faltas = faltasEnPrincipal(items, principalId ? (porAlmacen.get(principalId) ?? {}) : {});
    if (faltas.length === 0) {
      return {
        ok: true,
        principal: principal
          ? { id: principal.id, nombre: principal.name, esFurgoneta: principal.kind === "vehicle" }
          : null,
        faltas: [],
      };
    }
    const { data: prods } = await admin
      .from("products")
      .select("id, name")
      .eq("company_id", companyId)
      .in("id", faltas.map((f) => f.product_id));
    const nombres = new Map(((prods ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]));

    return {
      ok: true,
      principal: principal
        ? { id: principal.id, nombre: principal.name, esFurgoneta: principal.kind === "vehicle" }
        : null,
      faltas: faltas.map((f) => ({
        product_id: f.product_id,
        nombre: nombres.get(f.product_id) ?? "Producto",
        necesita: f.necesita,
        hay: f.hay,
        // Almacenes primero, después otras furgonetas; los que tienen, antes.
        opciones: almacenes
          .filter((w) => w.id !== principalId)
          .map((w) => ({
            id: w.id,
            nombre: w.name,
            esFurgoneta: w.kind === "vehicle",
            hay: (porAlmacen.get(w.id)?.[f.product_id] ?? 0) >= f.falta,
          }))
          .sort((a, b) => Number(b.hay) - Number(a.hay) || Number(a.esFurgoneta) - Number(b.esFurgoneta)),
      })),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error desconocido" };
  }
}
