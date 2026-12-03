import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { leerParametrosRetirada } from "@/modules/customers/retirada-logica";
import type { AcuseParte } from "./acuse-servidor";
import { siguienteTrabajo } from "./acuse-servidor";
import type { DatosParte } from "./datos-servidor";
import { leerNotasCierreRetirada, textoEstadoEquipo } from "./retirada";

/**
 * Acuse de la retirada (fase 9) y de la prueba gratuita (fase 11), leído del
 * servidor DESPUÉS de cerrar (Regla del Acuse). Cada bloque es tolerante a
 * fallos: si una lectura falla, ese bloque dice que no se ha podido leer.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

type Movimiento = { nombre: string; cantidad: number; almacen: string };

async function movimientos(
  admin: Admin,
  companyId: string,
  filtro: { columna: "installation_id" | "free_trial_id"; valor: string; tipo: string },
): Promise<Movimiento[] | null> {
  const { data, error } = await admin
    .from("stock_movements")
    .select("product_id, quantity, warehouse_id")
    .eq("company_id", companyId)
    .eq(filtro.columna, filtro.valor)
    .eq("movement_type", filtro.tipo);
  if (error) return null;
  const filas = (data ?? []) as Array<{ product_id: string; quantity: number; warehouse_id: string }>;
  const [productos, almacenes] = await Promise.all([
    nombres(admin, companyId, "products", filas.map((f) => f.product_id)),
    nombres(admin, companyId, "warehouses", filas.map((f) => f.warehouse_id)),
  ]);
  return filas.map((f) => ({
    nombre: productos.get(f.product_id) ?? "Equipo",
    cantidad: Math.abs(Number(f.quantity) || 0),
    almacen: almacenes.get(f.warehouse_id) ?? "almacén",
  }));
}

async function nombres(admin: Admin, companyId: string, tabla: "products" | "warehouses", ids: string[]): Promise<Map<string, string>> {
  const unicos = Array.from(new Set(ids.filter(Boolean)));
  const m = new Map<string, string>();
  if (unicos.length === 0) return m;
  try {
    // Los ids ya vienen de filas de la empresa; los productos pueden ser del
    // catálogo maestro, así que solo los almacenes se filtran por empresa.
    let q = admin.from(tabla).select("id, name").in("id", unicos);
    if (tabla === "warehouses") q = q.eq("company_id", companyId);
    const { data } = await q;
    for (const r of (data ?? []) as Array<{ id: string; name: string }>) m.set(r.id, r.name);
  } catch {
    /* sin nombres */
  }
  return m;
}

// ---------------------------------------------------------------------------
// Retirada
// ---------------------------------------------------------------------------

export type AcuseRetirada = {
  id: string;
  referencia: string;
  cliente: string;
  /** Equipos de la orden y si quedaron de baja. null = no se pudo leer. */
  equipos: Array<{ nombre: string; serie: string | null; deBaja: boolean }> | null;
  /** Entradas de stock por la retirada. null = no se pudo leer. */
  stock: Movimiento[] | null;
  /** Lo que quedó anotado al cerrar. */
  estado: string | null;
  desperfecto: string | null;
  destinoAnotado: string | null;
  /** Descarga pendiente de que la oficina la confirme (2026-12-03): el equipo va en la furgoneta. */
  descargaPendiente: boolean;
  siguiente: AcuseParte["siguiente"];
};

export async function leerAcuseRetirada(datos: DatosParte): Promise<AcuseRetirada | null> {
  if (datos.status !== "completed" || datos.kind !== "uninstall") return null;
  const admin = createAdminClient() as Admin;
  const companyId = datos.companyId;
  const { equipoIds } = leerParametrosRetirada(datos.notasOrden);

  let equipos: AcuseRetirada["equipos"] = null;
  try {
    if (equipoIds.length === 0) {
      equipos = [];
    } else {
      const { data, error } = await admin
        .from("customer_equipment")
        .select("id, product_id, serial_number, is_active")
        .eq("company_id", companyId)
        .in("id", equipoIds);
      if (!error) {
        const filas = (data ?? []) as Array<{ product_id: string | null; serial_number: string | null; is_active: boolean | null }>;
        const productos = await nombres(admin, companyId, "products", filas.map((f) => f.product_id ?? ""));
        equipos = filas.map((f) => ({
          nombre: (f.product_id && productos.get(f.product_id)) || "Equipo",
          serie: f.serial_number,
          deBaja: f.is_active === false,
        }));
      }
    }
  } catch {
    equipos = null;
  }

  let stock: AcuseRetirada["stock"] = null;
  try {
    stock = await movimientos(admin, companyId, { columna: "installation_id", valor: datos.id, tipo: "return" });
  } catch {
    stock = null;
  }

  const notas = leerNotasCierreRetirada(datos.notasOrden);
  let destinoAnotado: string | null = null;
  if (notas.destinoAnotado) {
    destinoAnotado = (await nombres(admin, companyId, "warehouses", [notas.destinoAnotado])).get(notas.destinoAnotado) ?? null;
  }

  return {
    id: datos.id,
    referencia: datos.referencia,
    cliente: datos.cliente.nombre,
    equipos,
    stock,
    estado: textoEstadoEquipo(notas.estado) ?? notas.estado,
    desperfecto: notas.desperfecto,
    destinoAnotado,
    descargaPendiente: await hayDescargaPendiente(admin, companyId, datos.id),
    siguiente: await siguienteTrabajo(datos.id),
  };
}

/** ¿La retirada dejó una descarga sin confirmar? Sin migración: false. */
async function hayDescargaPendiente(admin: Admin, companyId: string, installationId: string): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from("loading_requests")
      .select("id")
      .eq("company_id", companyId)
      .eq("installation_id", installationId)
      .eq("kind", "descarga")
      .in("status", ["requested", "preparing", "prepared", "in_transit"])
      .limit(1);
    return !error && (data ?? []).length > 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Prueba gratuita
// ---------------------------------------------------------------------------

export type AcusePrueba = {
  id: string;
  referencia: string;
  cliente: string;
  trialId: string;
  /** null = no se pudo leer la prueba. */
  prueba: { estado: string; instaladaEn: string | null; terminaEn: string | null; provisional: boolean | null } | null;
  stock: Movimiento[] | null;
  siguiente: AcuseParte["siguiente"];
};

export async function leerAcusePrueba(datos: DatosParte, nombreCliente: string): Promise<AcusePrueba | null> {
  const trialId = datos.freeTrialId;
  if (!trialId || datos.kind !== "free_trial") return null;
  const admin = createAdminClient() as Admin;
  const companyId = datos.companyId;

  let prueba: AcusePrueba["prueba"] = null;
  try {
    let r = await admin
      .from("free_trials")
      .select("status, installed_at, expires_at, is_provisional_install")
      .eq("id", trialId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (r.error) {
      r = await admin
        .from("free_trials")
        .select("status, installed_at, expires_at")
        .eq("id", trialId)
        .eq("company_id", companyId)
        .maybeSingle();
    }
    const t = r.data as {
      status: string;
      installed_at: string | null;
      expires_at: string | null;
      is_provisional_install?: boolean | null;
    } | null;
    if (!r.error && t) {
      prueba = {
        estado: t.status,
        instaladaEn: t.installed_at,
        terminaEn: t.expires_at,
        provisional: t.is_provisional_install ?? null,
      };
    }
  } catch {
    prueba = null;
  }
  // Aún sin instalar: no hay acuse (la página vuelve al parte).
  if (prueba && (prueba.estado === "draft" || prueba.estado === "scheduled")) return null;

  let stock: AcusePrueba["stock"] = null;
  try {
    stock = await movimientos(admin, companyId, { columna: "free_trial_id", valor: trialId, tipo: "outbound_trial" });
  } catch {
    stock = null;
  }

  return {
    id: datos.id,
    referencia: datos.referencia,
    cliente: nombreCliente,
    trialId,
    prueba,
    stock,
    siguiente: await siguienteTrabajo(datos.id),
  };
}
