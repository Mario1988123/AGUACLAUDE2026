import "server-only";

import type { SessionClaims } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { createClient } from "@/shared/lib/supabase/server";
import { getInstallation, getInstallationItems } from "@/modules/installations/actions";
import {
  listInstallationPhotosFull,
  listInstallationSignaturesFull,
  type InstallationPhoto,
} from "@/modules/installations/client-actions";
import { getTechPrepForInstallation } from "@/modules/installations/tech-prep-actions";
import { pagosDelAlcance } from "@/modules/contracts/instalaciones-por-direccion";
import { almacenPrincipal } from "@/modules/warehouses/origen-stock";
import type { GpsInicio, PagoParte } from "./estado";

/**
 * Cargador del parte nuevo (sección 8.5 del diseño). Llama a las funciones
 * que ya usa la ficha clásica (`instalaciones/[id]/page.tsx`) y repite sus
 * consultas pequeñas (pagos, contrato, cliente, dirección). La ficha clásica
 * no se toca.
 *
 * Devuelve `null` si la instalación no existe o el usuario no la ve (mismo
 * filtro de alcance que la ficha clásica).
 */

export type ItemParte = {
  id: string;
  productId: string;
  nombre: string;
  cantidad: number;
  serie: string | null;
};

/** De dónde sale cada equipo (Regla de lo que Sale), leído como en la fase 0. */
export type OrigenParte = {
  principal: { nombre: string; esFurgoneta: boolean; esLaMia: boolean } | null;
  /** Unidades «new» en el principal, por producto. */
  hay: Record<string, number>;
};

export type FirmaParte = { signer_role: string; context: string | null; signer_name: string; signed_at: string };

export type DatosParte = {
  id: string;
  referencia: string;
  status: string;
  kind: string;
  startedAt: string | null;
  scheduledAt: string | null;
  hasPreviousDamage: boolean | null;
  needsCountertopDrilling: boolean | null;
  gps: GpsInicio;
  contratoId: string | null;
  contratoEstado: string | null;
  incidenciaAbierta: boolean;
  cliente: { nombre: string; nif: string | null; telefono: string | null; email: string | null };
  direccion: { texto: string; esRespaldo: boolean; lat: number | null; lng: number | null } | null;
  items: ItemParte[];
  origen: OrigenParte;
  fotos: InstallationPhoto[];
  firmas: FirmaParte[];
  /** Pagos del alcance «esta» (varias direcciones) o todos. */
  pagos: PagoParte[];
  notasOficina: string | null;
};

type Fila = Record<string, unknown>;

function nombreDeSnapshot(c: Fila | null | undefined): { nombre: string; nif: string | null } {
  if (!c) return { nombre: "Cliente", nif: null };
  const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : "");
  const nombre = s("trade_name") || s("legal_name") || `${s("first_name")} ${s("last_name")}`.trim() || "Cliente";
  return { nombre, nif: s("tax_id") || null };
}

function textoDireccion(a: Fila): string {
  const v = (k: string) => (a[k] == null ? "" : String(a[k]));
  return [
    `${v("street_type")} ${v("street")} ${v("street_number")}`.trim(),
    a.portal ? `Portal ${v("portal")}` : null,
    a.floor ? v("floor") : null,
    a.door ? v("door") : null,
    v("postal_code") || null,
    v("city") || null,
  ]
    .filter(Boolean)
    .join(", ");
}

export async function leerDatosParte(id: string, session: SessionClaims): Promise<DatosParte | null> {
  const companyId = session.company_id;
  if (!companyId) return null;

  let inst: Fila;
  try {
    inst = (await getInstallation(id)) as Fila;
  } catch {
    return null;
  }
  const installerId = (inst.installer_user_id as string | null) ?? null;

  // Mismo alcance que la ficha clásica: nivel 2/3 solo ve lo de su gente.
  const { resolveVisibleUserIds } = await import("@/shared/lib/auth/role-scope");
  const visibles = await resolveVisibleUserIds(session);
  if (visibles !== null && (installerId == null || !visibles.includes(installerId))) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = (await createClient()) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const contratoId = (inst.contract_id as string | null) ?? null;

  const [items, fotos, firmasFull, prep] = await Promise.all([
    getInstallationItems(id).catch(() => []),
    listInstallationPhotosFull(id).catch(() => []),
    listInstallationSignaturesFull(id).catch(() => []),
    getTechPrepForInstallation(id).catch(() => ({ notes: "", media: [] })),
  ]);

  // Incidencias abiertas (las dos tablas, como la ficha clásica).
  let incidenciaAbierta = false;
  try {
    const [a, b] = await Promise.all([
      sb.from("installation_incidents").select("id").eq("installation_id", id).is("resolved_at", null).limit(1),
      sb.from("incidents").select("id").eq("installation_id", id).in("status", ["open", "assigned", "in_progress"]).limit(1),
    ]);
    incidenciaAbierta = (a.data ?? []).length > 0 || (b.data ?? []).length > 0;
  } catch {
    /* tabla aún no migrada: no bloquea */
  }

  // Pagos y contrato.
  let pagos: PagoParte[] = [];
  let contratoEstado: string | null = null;
  let customerId = (inst.customer_id as string | null) ?? null;
  let cliente = { nombre: "Cliente", nif: null as string | null, telefono: null as string | null, email: null as string | null };
  if (contratoId) {
    let rp = await sb
      .from("contract_payments")
      .select("id, concept, amount_cents, method, moment, status, cobrar_en_oficina")
      .eq("contract_id", contratoId)
      .order("display_order");
    if (rp.error) {
      rp = await sb
        .from("contract_payments")
        .select("id, concept, amount_cents, method, moment, status")
        .eq("contract_id", contratoId)
        .order("display_order");
    }
    pagos = (rp.data ?? []) as PagoParte[];
    const { data: ct } = await sb
      .from("contracts")
      .select("customer_id, customer_snapshot, status")
      .eq("id", contratoId)
      .maybeSingle();
    if (ct) {
      contratoEstado = (ct.status as string | null) ?? null;
      customerId = customerId ?? (ct.customer_id as string | null) ?? null;
      cliente = { ...cliente, ...nombreDeSnapshot(ct.customer_snapshot as Fila | null) };
    }
    if (inst.kind === "normal") {
      const { cobroPorInstalacionDe } = await import("@/modules/contracts/instalaciones-por-direccion-servidor");
      const c = await cobroPorInstalacionDe(admin, { companyId, contractId: contratoId, installationId: id });
      if (c) {
        const conLinea = pagos.map((p) => ({ ...p, contract_item_id: c.lineaDePago[p.id] ?? null }));
        pagos = pagosDelAlcance(conLinea, new Set(c.lineasDeEsta), "esta");
      }
    }
  }

  // Contacto del cliente con admin + company_id (con RLS el técnico lo veía vacío).
  if (customerId) {
    const { data: c } = await admin
      .from("customers")
      .select("email, phone_primary")
      .eq("id", customerId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (c) cliente = { ...cliente, telefono: c.phone_primary ?? null, email: c.email ?? null };
  }

  // Dirección: la de la instalación o, si no tiene, la principal del cliente (respuesta 4).
  let direccion: DatosParte["direccion"] = null;
  let idDireccion = (inst.address_id as string | null) ?? null;
  let esRespaldo = false;
  if (!idDireccion) {
    const { direccionRespaldoDeCliente } = await import("@/modules/installations/direccion-instalacion-servidor");
    idDireccion = await direccionRespaldoDeCliente(admin, companyId, customerId);
    esRespaldo = !!idDireccion;
  }
  if (idDireccion) {
    const { data: a } = await admin
      .from("addresses")
      .select("street_type, street, street_number, portal, floor, door, postal_code, city, latitude, longitude")
      .eq("id", idDireccion)
      .eq("company_id", companyId)
      .maybeSingle();
    if (a) {
      const texto = textoDireccion(a as Fila);
      if (texto) {
        direccion = {
          texto,
          esRespaldo,
          lat: a.latitude == null ? null : Number(a.latitude),
          lng: a.longitude == null ? null : Number(a.longitude),
        };
      }
    }
  }

  const origen = await leerOrigen(admin, {
    companyId,
    sourceWarehouseId: (inst.source_warehouse_id as string | null) ?? null,
    installerId,
    userId: session.user_id,
    productIds: items.map((x) => x.product_id),
  });

  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    id,
    referencia: (inst.reference_code as string | null) ?? `#${id.slice(0, 8)}`,
    status: String(inst.status ?? "scheduled"),
    kind: String(inst.kind ?? "normal"),
    startedAt: (inst.started_at as string | null) ?? null,
    scheduledAt: (inst.scheduled_at as string | null) ?? null,
    hasPreviousDamage: (inst.has_previous_damage as boolean | null) ?? null,
    needsCountertopDrilling: (inst.needs_countertop_drilling as boolean | null) ?? null,
    gps: {
      lat: num(inst.geo_started_lat),
      lng: num(inst.geo_started_lng),
      metros: num(inst.geo_distance_to_address_m),
      lejos: (inst.started_far_from_address as boolean | null | undefined) ?? null,
    },
    contratoId,
    contratoEstado,
    incidenciaAbierta,
    cliente,
    direccion,
    items: items.map((x) => ({
      id: x.id,
      productId: x.product_id,
      nombre: x.product_name,
      cantidad: Number(x.quantity) || 1,
      serie: x.serial_number,
    })),
    origen,
    fotos,
    // Sin la imagen de la firma: aquí solo hace falta saber cuál hay.
    firmas: firmasFull.map((s) => ({
      signer_role: s.signer_role,
      context: s.context,
      signer_name: s.signer_name,
      signed_at: s.signed_at,
    })),
    pagos,
    notasOficina: prep.notes?.trim() ? prep.notes.trim() : null,
  };
}

/**
 * Almacén principal y unidades por producto, con la misma regla que
 * `stockParaCierreAction` (fase 0): el almacén puesto a mano o la furgoneta
 * del técnico asignado.
 */
async function leerOrigen(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  o: {
    companyId: string;
    sourceWarehouseId: string | null;
    installerId: string | null;
    userId: string;
    productIds: string[];
  },
): Promise<OrigenParte> {
  try {
    let furgonetaId: string | null = null;
    if (o.installerId) {
      const { data } = await admin
        .from("warehouses")
        .select("id")
        .eq("company_id", o.companyId)
        .eq("kind", "vehicle")
        .eq("assigned_user_id", o.installerId)
        .is("deleted_at", null)
        .limit(1);
      furgonetaId = (data?.[0]?.id as string | undefined) ?? null;
    }
    const principalId = almacenPrincipal({ sourceWarehouseId: o.sourceWarehouseId, furgonetaTecnicoId: furgonetaId });
    if (!principalId) return { principal: null, hay: {} };
    const { data: wh } = await admin
      .from("warehouses")
      .select("id, name, kind, assigned_user_id")
      .eq("id", principalId)
      .eq("company_id", o.companyId)
      .maybeSingle();
    if (!wh) return { principal: null, hay: {} };
    const hay: Record<string, number> = {};
    const ids = Array.from(new Set(o.productIds.filter(Boolean)));
    if (ids.length > 0) {
      const { data: st } = await admin
        .from("warehouse_stock")
        .select("product_id, quantity")
        .eq("company_id", o.companyId)
        .eq("warehouse_id", principalId)
        .eq("state", "new")
        .in("product_id", ids);
      for (const r of (st ?? []) as Array<{ product_id: string; quantity: number }>) {
        hay[r.product_id] = (hay[r.product_id] ?? 0) + Math.max(0, Number(r.quantity) || 0);
      }
    }
    return {
      principal: {
        nombre: wh.name as string,
        esFurgoneta: wh.kind === "vehicle",
        esLaMia: wh.kind === "vehicle" && wh.assigned_user_id === o.userId,
      },
      hay,
    };
  } catch (e) {
    console.error("[parte] origen del stock:", e);
    return { principal: null, hay: {} };
  }
}
