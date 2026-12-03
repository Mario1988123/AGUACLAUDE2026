import "server-only";

import { furgonetaDeTecnico } from "@/modules/warehouses/descarga-servidor";
import type { SessionClaims } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { leerParametrosRetirada } from "@/modules/customers/retirada-logica";
import { puedeInstalarPrueba } from "@/modules/free-trials/permisos";
import type { DatosParte } from "./datos-servidor";
import { equiposDeNotasRetirada } from "./retirada";

/**
 * Cargadores de la retirada (fase 9) y de la prueba gratuita (fase 11).
 * Parten de `leerDatosParte` (mismo alcance que la ficha clásica) y añaden
 * lo que cada parte clásico lee en su página: almacenes de destino de la
 * retirada (`instalaciones/[id]/page.tsx`) y prueba, equipos y firmante de
 * la prueba (`pruebas-gratuitas/[id]/page.tsx`). Admin + company_id en todo.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;
type Fila = Record<string, string | null | undefined>;

function nombreDeFicha(f: Fila | null): { nombre: string; nif: string | null } | null {
  if (!f) return null;
  const nombre =
    f.party_kind === "company"
      ? f.trade_name || f.legal_name || ""
      : `${f.first_name ?? ""} ${f.last_name ?? ""}`.trim() || f.trade_name || f.legal_name || "";
  return nombre ? { nombre, nif: f.tax_id ?? null } : null;
}

/** Nombre y NIF del cliente (o del lead de la prueba), si el contrato no lo dio. */
async function titular(
  admin: Admin,
  companyId: string,
  o: { customerId: string | null; leadId?: string | null },
): Promise<{ nombre: string; nif: string | null } | null> {
  const cols = "party_kind, legal_name, trade_name, first_name, last_name, tax_id";
  try {
    if (o.customerId) {
      const { data } = await admin.from("customers").select(cols).eq("id", o.customerId).eq("company_id", companyId).maybeSingle();
      const r = nombreDeFicha(data as Fila | null);
      if (r) return r;
    }
    if (o.leadId) {
      const { data } = await admin.from("leads").select(cols).eq("id", o.leadId).eq("company_id", companyId).maybeSingle();
      return nombreDeFicha(data as Fila | null);
    }
  } catch {
    /* sin nombre: «Cliente» */
  }
  return null;
}

// ---------------------------------------------------------------------------
// Retirada
// ---------------------------------------------------------------------------

export type DatosRetirada = {
  base: DatosParte;
  /** Equipos de la orden (de sus notas), para leerlos antes de retirar. */
  equipos: Array<{ nombre: string; marca: string | null }>;
  /** Mismos almacenes que el clásico: todos los de la empresa, por nombre. */
  almacenes: Array<{ id: string; nombre: string; usados: boolean; furgoneta: boolean }>;
  /** Almacén de la orden (`destination_warehouse_id=`): el propuesto para la descarga. */
  destinoOrden: string | null;
  /** Furgoneta del técnico (2026-12-03): si la tiene, el equipo va en ella hasta que la oficina confirme. */
  furgonetaId: string | null;
};

export async function leerDatosRetirada(base: DatosParte): Promise<DatosRetirada> {
  const admin = createAdminClient() as Admin;
  let almacenes: DatosRetirada["almacenes"] = [];
  try {
    const { data } = await admin
      .from("warehouses")
      .select("id, name, kind, is_used_equipment_default")
      .eq("company_id", base.companyId)
      .is("deleted_at", null)
      .order("name");
    almacenes = ((data ?? []) as Array<{ id: string; name: string; kind: string; is_used_equipment_default: boolean | null }>).map((w) => ({
      id: w.id,
      nombre: w.name,
      usados: w.is_used_equipment_default === true,
      furgoneta: w.kind === "vehicle",
    }));
  } catch {
    /* sin almacenes: el paso lo dice */
  }
  // Misma regla que el cierre (aplicarCierreRetirada): la furgoneta del
  // técnico de la orden y, si no tiene, la de quien abre el parte.
  let furgonetaId: string | null = null;
  try {
    const { data: inst } = await admin
      .from("installations")
      .select("installer_user_id")
      .eq("id", base.id)
      .eq("company_id", base.companyId)
      .maybeSingle();
    furgonetaId = await furgonetaDeTecnico(admin, base.companyId, [
      (inst as { installer_user_id: string | null } | null)?.installer_user_id ?? null,
      base.userId,
    ]);
  } catch {
    /* sin furgoneta: el paso dice que entra directamente */
  }
  const datos = base.cliente.nombre === "Cliente" ? await titular(admin, base.companyId, { customerId: base.customerId }) : null;
  return {
    base: datos ? { ...base, cliente: { ...base.cliente, nombre: datos.nombre, nif: base.cliente.nif ?? datos.nif } } : base,
    equipos: equiposDeNotasRetirada(base.notasOrden),
    almacenes,
    destinoOrden: leerParametrosRetirada(base.notasOrden).destinoAlmacenId,
    furgonetaId,
  };
}

// ---------------------------------------------------------------------------
// Prueba gratuita
// ---------------------------------------------------------------------------

export type DatosPrueba = {
  base: DatosParte;
  trialId: string;
  /** draft · scheduled · installed… */
  estado: string;
  dias: number | null;
  /** Lo puede instalar quien mira (instalador asignado, admin o director técnico). */
  puedeInstalar: boolean;
  equipos: Array<{ productId: string; nombre: string; cantidad: number; serie: string | null }>;
  /** Origen del stock con la regla de `descontarStockPrueba` (I3). */
  almacen: { nombre: string; esLaMia: boolean } | null;
  hay: Record<string, number>;
  /** Almacén principal de respaldo cuando el principal es la furgoneta. */
  respaldo: { nombre: string; hay: Record<string, number> } | null;
};

export async function leerDatosPrueba(base: DatosParte, session: SessionClaims): Promise<DatosPrueba | null> {
  const trialId = base.freeTrialId;
  if (!trialId) return null;
  const admin = createAdminClient() as Admin;
  const { data: t, error } = await admin
    .from("free_trials")
    .select("id, status, duration_days, assigned_installer_user_id, customer_id, lead_id")
    .eq("id", trialId)
    .eq("company_id", base.companyId)
    .maybeSingle();
  if (error || !t) return null;
  const prueba = t as {
    status: string;
    duration_days: number | null;
    assigned_installer_user_id: string | null;
    customer_id: string | null;
    lead_id: string | null;
  };

  const { data: its } = await admin
    .from("free_trial_items")
    .select("product_id, product_name_snapshot, quantity, serial_number")
    .eq("free_trial_id", trialId);
  const equipos = ((its ?? []) as Array<{
    product_id: string;
    product_name_snapshot: string | null;
    quantity: number | null;
    serial_number: string | null;
  }>).map((i) => ({
    productId: i.product_id,
    nombre: i.product_name_snapshot ?? "Equipo",
    cantidad: Number(i.quantity) || 1,
    serie: i.serial_number,
  }));

  // Misma regla que el descuento (`descontarStockPrueba`, I3): la furgoneta
  // del instalador asignado y, de respaldo, el almacén principal; con el
  // stock de la única variante con stock de cada gama (I4).
  let almacen: DatosPrueba["almacen"] = null;
  let hay: Record<string, number> = {};
  let respaldo: DatosPrueba["respaldo"] = null;
  try {
    const { almacenesDePrueba } = await import("@/modules/free-trials/stock-prueba-servidor");
    const { variantesDeGamas, idsConVariantes } = await import("@/modules/warehouses/stock-variantes-servidor");
    const { stockConVariantes } = await import("@/modules/warehouses/stock-variantes");
    const whs = await almacenesDePrueba(admin, base.companyId, prueba.assigned_installer_user_id ?? session.user_id);
    const ids = Array.from(new Set(equipos.map((e) => e.productId).filter(Boolean)));
    const variantesDe = ids.length > 0 ? await variantesDeGamas(admin, base.companyId, ids) : {};
    const leer = async (warehouseId: string): Promise<Record<string, number>> => {
      if (ids.length === 0) return {};
      const { data: st } = await admin
        .from("warehouse_stock")
        .select("product_id, quantity")
        .eq("company_id", base.companyId)
        .eq("warehouse_id", warehouseId)
        .eq("state", "new")
        .in("product_id", idsConVariantes(ids, variantesDe));
      const porProducto: Record<string, number> = {};
      for (const r of (st ?? []) as Array<{ product_id: string; quantity: number }>) {
        porProducto[r.product_id] = (porProducto[r.product_id] ?? 0) + Math.max(0, Number(r.quantity) || 0);
      }
      return stockConVariantes(porProducto, variantesDe, ids);
    };
    if (whs.principal) {
      almacen = { nombre: whs.principal.name, esLaMia: whs.principal.assigned_user_id === session.user_id };
      hay = await leer(whs.principal.id);
    }
    if (whs.respaldo) respaldo = { nombre: whs.respaldo.name, hay: await leer(whs.respaldo.id) };
  } catch (e) {
    console.error("[parte] origen de la prueba:", e);
    almacen = null;
  }

  const datos = await titular(admin, base.companyId, { customerId: prueba.customer_id, leadId: prueba.lead_id });
  return {
    base: datos ? { ...base, cliente: { ...base.cliente, nombre: datos.nombre, nif: datos.nif } } : base,
    trialId,
    estado: prueba.status,
    dias: prueba.duration_days ?? null,
    puedeInstalar: puedeInstalarPrueba(session, prueba.assigned_installer_user_id),
    equipos,
    almacen,
    hay,
    respaldo,
  };
}
