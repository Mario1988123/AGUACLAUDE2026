import "server-only";

import { agruparPorProducto } from "@/modules/warehouses/origen-stock";
import { almacenesPrueba } from "./stock-prueba";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/**
 * Stock de una prueba gratuita al instalarla (Superauditoría 2026-12-03, I3).
 *
 * Misma idea que el cierre de una instalación (`decrementStockForInstallation`):
 *  1. Sale de la furgoneta del instalador asignado (regla única de
 *     `furgoneta-tecnico.ts`).
 *  2. Lo que la furgoneta no cubra (o todo, si no tiene furgoneta) sale del
 *     almacén principal de la empresa. [decide] La prueba no tiene la
 *     pregunta «¿De dónde lo has cogido?»: el respaldo es siempre el
 *     principal, que es donde está el stock hoy.
 *  3. Con variantes (I4): si la gama no tiene y su única variante sí, sale
 *     de la variante (`decrementarConVariantes`).
 *  4. Lo que nadie cubra, o un error al descontar, NO se calla: evento
 *     `free_trial.stock_shortage` y aviso a admin y director técnico.
 *
 * Idempotente: si la prueba ya tiene movimientos `outbound_trial`, no hace nada.
 */

export type AlmacenPrueba = { id: string; name: string; assigned_user_id: string | null };

/** Almacén principal (kind main) activo de la empresa, el más antiguo. */
export async function almacenPrincipalEmpresa(admin: Admin, companyId: string): Promise<AlmacenPrueba | null> {
  const { data } = await admin
    .from("warehouses")
    .select("id, name, assigned_user_id")
    .eq("company_id", companyId)
    .eq("kind", "main")
    .eq("is_active", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as AlmacenPrueba | null) ?? null;
}

/** Furgoneta del instalador (si tiene) y almacén principal de respaldo. */
export async function almacenesDePrueba(
  admin: Admin,
  companyId: string,
  installerId: string | null,
): Promise<{ principal: AlmacenPrueba | null; respaldo: AlmacenPrueba | null }> {
  const { furgonetaFilaDeTecnico } = await import("@/modules/warehouses/furgoneta-tecnico");
  const furgo = await furgonetaFilaDeTecnico(admin, companyId, [installerId]);
  const main = await almacenPrincipalEmpresa(admin, companyId);
  const { principalId, respaldoId } = almacenesPrueba({ furgonetaId: furgo?.id ?? null, mainId: main?.id ?? null });
  const porId = (id: string | null): AlmacenPrueba | null =>
    !id ? null : furgo && furgo.id === id ? furgo : main && main.id === id ? main : null;
  return { principal: porId(principalId), respaldo: porId(respaldoId) };
}

export type ResultadoStockPrueba = {
  movidas: number;
  faltas: Array<{ product_id: string; necesita: number; movidas: number; variantes_ambiguas?: boolean }>;
  errores: string[];
  yaDescontada: boolean;
};

export async function descontarStockPrueba(
  admin: Admin,
  o: { companyId: string; trialId: string; installerId: string | null; performedBy: string },
): Promise<ResultadoStockPrueba> {
  const out: ResultadoStockPrueba = { movidas: 0, faltas: [], errores: [], yaDescontada: false };

  // Idempotencia: una prueba solo descuenta una vez.
  const { data: previos } = await admin
    .from("stock_movements")
    .select("id")
    .eq("company_id", o.companyId)
    .eq("free_trial_id", o.trialId)
    .eq("movement_type", "outbound_trial")
    .limit(1);
  if ((previos ?? []).length > 0) return { ...out, yaDescontada: true };

  const { data: items, error: itemsErr } = await admin
    .from("free_trial_items")
    .select("product_id, quantity")
    .eq("free_trial_id", o.trialId);
  if (itemsErr) out.errores.push(`equipos de la prueba: ${itemsErr.message}`);
  const lineas = agruparPorProducto((items ?? []) as Array<{ product_id: string; quantity: number }>);

  let principal: AlmacenPrueba | null = null;
  let respaldo: AlmacenPrueba | null = null;
  try {
    ({ principal, respaldo } = await almacenesDePrueba(admin, o.companyId, o.installerId));
  } catch (e) {
    out.errores.push(`almacenes: ${e instanceof Error ? e.message : String(e)}`);
  }

  const { decrementarConVariantes } = await import("@/modules/warehouses/stock-decrement");
  for (const l of lineas) {
    let movidas = 0;
    let ambigua = false;
    for (const [wh, nota] of [
      [principal, principal && principal.id !== respaldo?.id && respaldo ? "Salida prueba gratuita (furgoneta del técnico)" : "Salida prueba gratuita"],
      [respaldo, "Salida prueba gratuita (la furgoneta no tenía: del almacén principal)"],
    ] as Array<[AlmacenPrueba | null, string]>) {
      if (!wh || movidas >= l.quantity) continue;
      try {
        const r = await decrementarConVariantes({
          company_id: o.companyId,
          warehouse_id: wh.id,
          product_id: l.product_id,
          quantity: l.quantity - movidas,
          movement_type: "outbound_trial",
          free_trial_id: o.trialId,
          performed_by: o.performedBy,
          notes: nota,
        });
        movidas += r.moved;
        ambigua = ambigua || r.ambigua;
      } catch (e) {
        out.errores.push(`${l.product_id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    out.movidas += movidas;
    if (movidas < l.quantity) {
      out.faltas.push({
        product_id: l.product_id,
        necesita: l.quantity,
        movidas,
        ...(ambigua ? { variantes_ambiguas: true } : {}),
      });
    }
  }

  if (out.faltas.length > 0 || out.errores.length > 0) {
    console.error("[descontarStockPrueba] stock sin cuadrar:", o.trialId, out.faltas, out.errores);
    try {
      await admin.from("events").insert({
        company_id: o.companyId,
        subject_type: "free_trial",
        subject_id: o.trialId,
        kind: "free_trial.stock_shortage",
        payload: {
          faltas: out.faltas,
          errores: out.errores,
          almacen: principal?.id ?? null,
          respaldo: respaldo?.id ?? null,
        },
        actor_user_id: o.performedBy,
      });
    } catch (e) {
      console.error("[descontarStockPrueba] evento:", e);
    }
    try {
      const { notifyByRoles } = await import("@/modules/notifications/notifier");
      const { textoAvisoStockPrueba } = await import("./stock-prueba");
      await notifyByRoles(o.companyId, ["company_admin", "technical_director"], {
        kind: "free_trial.stock_shortage",
        category: "alert",
        severity: "warning",
        title: "Prueba gratuita instalada sin descontar todo el stock",
        body: textoAvisoStockPrueba({
          faltas: out.faltas.length,
          errores: out.errores.length,
          sinAlmacen: !principal,
          ambiguas: out.faltas.some((f) => f.variantes_ambiguas),
        }),
        subject_type: "free_trial",
        subject_id: o.trialId,
        action_url: `/pruebas-gratuitas/${o.trialId}`,
      });
    } catch (e) {
      console.error("[descontarStockPrueba] aviso:", e);
    }
  }
  return out;
}
