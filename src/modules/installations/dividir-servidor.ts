import "server-only";

/**
 * «Dividir instalación» y la vista «por dirección» de la ficha del contrato:
 * lo que toca la BD. Lógica pura en `dividir-instalacion.ts`.
 */

import { multiDireccionDeEmpresa } from "@/modules/asistente/ajustes-servidor";
import { leerRepartoDeContrato } from "@/modules/contracts/instalaciones-por-direccion-servidor";
import { lineasConUnidadesPendientes } from "@/modules/contracts/instalaciones-por-direccion";
import {
  agruparPorDireccion,
  puedeDividir,
  type GrupoDireccion,
  type InstalacionResumen,
  type ItemDeInstalacion,
} from "./dividir-instalacion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type EquipoParaDividir = {
  id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  parent_item_id: string | null;
};

/** ¿El error de PostgREST/Postgres es «no existe la columna X»? */
export function esColumnaInexistente(err: { message?: string | null; code?: string | null } | null, columna: string): boolean {
  if (!err) return false;
  const m = err.message ?? "";
  return (err.code === "42703" || err.code === "PGRST204" || /does not exist|could not find/i.test(m)) && m.includes(columna);
}

/**
 * ¿Esta instalación salió de «Dividir»? (auditoría 2026-12-03, M8: la parte
 * dividida no da points_per_installation propios). Mira `dividida_de`; sin la
 * columna (migración 20261203130000 sin aplicar) o si está vacía, busca el
 * evento `installation.split` que la creó (cubre también las divididas antes
 * de la migración). Ante un error de lectura devuelve false: se dan los
 * puntos como siempre.
 */
export async function esInstalacionDividida(db: Db, companyId: string, installationId: string): Promise<boolean> {
  const r = await db
    .from("installations")
    .select("dividida_de")
    .eq("id", installationId)
    .eq("company_id", companyId)
    .maybeSingle();
  if (!r.error && (r.data as { dividida_de: string | null } | null)?.dividida_de) return true;
  if (r.error && !esColumnaInexistente(r.error, "dividida_de")) return false;
  const { data: ev, error: evErr } = await db
    .from("events")
    .select("id")
    .eq("company_id", companyId)
    .eq("kind", "installation.split")
    .eq("payload->>nueva_instalacion_id", installationId)
    .limit(1);
  if (evErr) return false;
  return ((ev ?? []) as unknown[]).length > 0;
}

/** Líneas de una instalación con su vínculo de pack (sin la columna, sin pack). */
export async function lineasDeInstalacion(db: Db, installationId: string): Promise<EquipoParaDividir[]> {
  let r = await db
    .from("installation_items")
    .select("id, product_id, quantity, parent_item_id, display_order")
    .eq("installation_id", installationId)
    .order("display_order");
  if (r.error) {
    r = await db
      .from("installation_items")
      .select("id, product_id, quantity, display_order")
      .eq("installation_id", installationId)
      .order("display_order");
  }
  if (r.error) throw new Error(r.error.message);
  const filas = (r.data ?? []) as Array<{
    id: string;
    product_id: string;
    quantity: number;
    parent_item_id?: string | null;
  }>;
  const ids = Array.from(new Set(filas.map((f) => f.product_id)));
  const nombres = new Map<string, string>();
  if (ids.length > 0) {
    const { data: prods } = await db.from("products").select("id, name").in("id", ids);
    for (const p of (prods ?? []) as Array<{ id: string; name: string }>) nombres.set(p.id, p.name);
  }
  return filas.map((f) => ({
    id: f.id,
    product_id: f.product_id,
    product_name: nombres.get(f.product_id) ?? "Producto sin nombre",
    quantity: f.quantity,
    parent_item_id: f.parent_item_id ?? null,
  }));
}

/**
 * Ficha de la instalación: equipos para el botón «Dividir instalación», o
 * null si no se ofrece (interruptor apagado, contrato de siempre, instalación
 * empezada/cerrada o un solo equipo). Ante cualquier error, null: la ficha
 * queda como siempre.
 */
export async function contextoDivision(
  admin: Db,
  opts: {
    companyId: string;
    installation: { id: string; kind: string; status: string; contract_id: string | null };
  },
): Promise<EquipoParaDividir[] | null> {
  const { companyId, installation: i } = opts;
  try {
    if (!i.contract_id || i.kind !== "normal") return null;
    const [multi, reparto] = await Promise.all([
      multiDireccionDeEmpresa(admin, companyId),
      leerRepartoDeContrato(admin, i.contract_id),
    ]);
    if (!multi || reparto !== "por_direccion") return null;
    const items = await lineasDeInstalacion(admin, i.id);
    return puedeDividir({ multiDireccion: multi, reparto, kind: i.kind, status: i.status, items }) ? items : null;
  } catch {
    return null;
  }
}

export type InstalacionesPorDireccion = {
  grupos: Array<GrupoDireccion & { texto: string }>;
  /** Líneas del contrato sin ninguna instalación viva (para «Generar instalación»). */
  lineasSinInstalacion: number;
  /** Unidades (equipos) que faltan por instalar en esas líneas. */
  unidadesSinInstalacion: number;
};

function textoDireccion(d: {
  label: string | null;
  street: string | null;
  street_number: string | null;
  city: string | null;
}): string {
  const calle = [[d.street, d.street_number].filter(Boolean).join(", "), d.city].filter(Boolean).join(" · ");
  return [d.label?.trim(), calle].filter(Boolean).join(" — ") || "Dirección sin datos";
}

/**
 * Ficha del contrato: sus instalaciones agrupadas por dirección («Calle X ·
 * 3 equipos · 2 instalaciones»). Solo en contratos 'por_direccion'; en
 * cualquier otro, o ante error, null y la ficha queda como siempre. Con el
 * cliente del usuario (la ficha ya está autorizada).
 */
export async function instalacionesPorDireccionDeContrato(
  db: Db,
  contractId: string,
): Promise<InstalacionesPorDireccion | null> {
  try {
    if ((await leerRepartoDeContrato(db, contractId)) !== "por_direccion") return null;
    const { data: insts, error } = await db
      .from("installations")
      .select("id, reference_code, status, scheduled_at, address_id, created_at")
      .eq("contract_id", contractId)
      .eq("kind", "normal")
      .is("deleted_at", null)
      .order("created_at", { ascending: true });
    if (error) return null;
    const lista = (insts ?? []) as InstalacionResumen[];
    const ids = lista.map((i) => i.id);
    let items: ItemDeInstalacion[] = [];
    if (ids.length > 0) {
      let r = await db
        .from("installation_items")
        .select("id, installation_id, product_id, quantity, parent_item_id, display_order")
        .in("installation_id", ids);
      if (r.error) {
        r = await db
          .from("installation_items")
          .select("id, installation_id, product_id, quantity, display_order")
          .in("installation_id", ids);
      }
      if (r.error) return null;
      items = (r.data ?? []) as ItemDeInstalacion[];
    }
    // Unidades cubiertas por instalaciones vivas, sumando cantidades por
    // display_order (auditoría 2026-12-03 I4: una parte dividida por
    // unidades que se borra deja la diferencia sin instalación).
    const vivas = new Set(lista.filter((i) => i.status !== "cancelled").map((i) => i.id));
    const cubiertas = (items as Array<ItemDeInstalacion & { display_order?: number | null }>)
      .filter((it) => vivas.has(it.installation_id))
      .map((it) => ({ display_order: it.display_order ?? null, quantity: it.quantity ?? null }));
    const { data: lineas } = await db
      .from("contract_items")
      .select("id, display_order, quantity")
      .eq("contract_id", contractId);
    const pendientes = lineasConUnidadesPendientes(
      (lineas ?? []) as Array<{ display_order: number | null; quantity: number }>,
      cubiertas,
    );
    const sinInstalacion = pendientes.length;
    const unidadesSinInstalacion = pendientes.reduce((n, l) => n + l.quantity, 0);

    const grupos = agruparPorDireccion(lista, items);
    const dirIds = grupos.map((g) => g.addressId).filter(Boolean) as string[];
    const textos = new Map<string, string>();
    if (dirIds.length > 0) {
      const { data: dirs } = await db
        .from("addresses")
        .select("id, label, street, street_number, city")
        .in("id", dirIds);
      for (const d of (dirs ?? []) as Array<{
        id: string;
        label: string | null;
        street: string | null;
        street_number: string | null;
        city: string | null;
      }>) {
        textos.set(d.id, textoDireccion(d));
      }
    }
    return {
      grupos: grupos.map((g) => ({
        ...g,
        texto: g.addressId ? (textos.get(g.addressId) ?? "Otra dirección") : "Dirección principal",
      })),
      lineasSinInstalacion: sinInstalacion,
      unidadesSinInstalacion,
    };
  } catch {
    return null;
  }
}
