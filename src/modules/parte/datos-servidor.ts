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
import { caminoMantenimiento, condicionesDeLinea, textoCondiciones } from "@/modules/mant-por-maquina/logica";
import type { MaintenancePlan } from "@/modules/maintenance-plans/actions";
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

/**
 * Bloque «Mantenimiento» del cierre (sección 5.8), según el contrato:
 * por máquina (lista en lectura), de siempre con mantenimiento (los dos
 * campos de hoy) o sin mantenimiento (la oferta de plan de hoy).
 */
export type MantParte =
  | { tipo: "por_maquina"; lineas: Array<{ id: string; nombre: string; texto: string }> }
  | { tipo: "por_contrato"; periodicidad: number; meses: number }
  | { tipo: "oferta"; planes: MaintenancePlan[] }
  | { tipo: "nada" };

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
  /** signed_at del contrato (pending_data firmado deja instalar, I6). */
  contratoFirmadoEn?: string | null;
  incidenciaAbierta: boolean;
  cliente: { nombre: string; nif: string | null; telefono: string | null; email: string | null };
  direccion: { texto: string; esRespaldo: boolean; lat: number | null; lng: number | null } | null;
  items: ItemParte[];
  origen: OrigenParte;
  fotos: InstallationPhoto[];
  firmas: FirmaParte[];
  /** Pagos del alcance «esta» (varias direcciones) o todos. */
  pagos: PagoParte[];
  /** Todos los pagos del contrato, con su línea (para el selector de alcance). */
  pagosTodos: PagoParte[];
  /** Líneas del contrato que van en esta instalación; null = no hay selector. */
  lineasDeEsta: string[] | null;
  /** Solo admin y director comercial editan un cobro ya cobrado (como hoy). */
  puedeEditarCobros: boolean;
  mantenimiento: MantParte;
  customerId: string | null;
  notasOficina: string | null;
  /** Para la clave del borrador local. */
  companyId: string;
  userId: string;
  /** Notas de la orden (la retirada lleva ahí sus equipos y su destino). */
  notasOrden: string | null;
  /** Prueba gratuita de la que sale esta instalación (kind free_trial). */
  freeTrialId: string | null;
};

type Fila = Record<string, unknown>;

export function nombreDeSnapshot(c: Fila | null | undefined): { nombre: string; nif: string | null } {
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
  let pagosTodos: PagoParte[] = [];
  let lineasDeEsta: string[] | null = null;
  let contratoEstado: string | null = null;
  let contratoFirmadoEn: string | null = null;
  let mantenimiento: MantParte = { tipo: "nada" };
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
    pagosTodos = pagos;
    // Con admin + company_id (Superauditoría 2026-12-03, I1): el instalador no
    // tiene permiso de contratos por RLS y veía «Cliente», sin NIF, sin
    // mantenimiento y sin el bloqueo de contrato sin firmar. Ya está
    // autorizado: el alcance de arriba exige que la instalación sea suya (o
    // de su gente si es nivel 2; nivel 1 lo ve todo).
    const { data: ct } = await admin
      .from("contracts")
      .select(
        "customer_id, customer_snapshot, status, signed_at, maintenance_included, plan_type, maintenance_periodicity_months, maintenance_months_included, duration_months",
      )
      .eq("id", contratoId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (ct) {
      contratoEstado = (ct.status as string | null) ?? null;
      contratoFirmadoEn = (ct.signed_at as string | null) ?? null;
      customerId = customerId ?? (ct.customer_id as string | null) ?? null;
      cliente = { ...cliente, ...nombreDeSnapshot(ct.customer_snapshot as Fila | null) };
    }
    if (inst.kind === "normal") {
      const { cobroPorInstalacionDe } = await import("@/modules/contracts/instalaciones-por-direccion-servidor");
      const c = await cobroPorInstalacionDe(admin, { companyId, contractId: contratoId, installationId: id });
      if (c) {
        const conLinea = pagos.map((p) => ({ ...p, contract_item_id: c.lineaDePago[p.id] ?? null }));
        pagosTodos = conLinea;
        lineasDeEsta = c.lineasDeEsta;
        pagos = pagosDelAlcance(conLinea, new Set(c.lineasDeEsta), "esta");
      }
    }
    mantenimiento = await leerMantenimiento(admin, {
      companyId,
      contratoId,
      contrato: (ct as Fila | null) ?? null,
      lineasDeEsta,
      customerId,
    });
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
    contratoFirmadoEn,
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
    pagosTodos,
    lineasDeEsta,
    puedeEditarCobros:
      session.is_superadmin || session.roles.includes("company_admin") || session.roles.includes("commercial_director"),
    mantenimiento,
    customerId,
    notasOficina: prep.notes?.trim() ? prep.notes.trim() : null,
    companyId,
    userId: session.user_id,
    notasOrden: (inst.notes as string | null) ?? null,
    freeTrialId: (inst.free_trial_id as string | null) ?? null,
  };
}

/**
 * Qué enseña el bloque «Mantenimiento» del cierre. Mismas reglas que el parte
 * clásico (`installation-wizard.tsx`, paso 6 y ventana de periodicidad), con
 * la diferencia de la sección 5.8: un contrato por máquina NO pregunta nada
 * (evita D5), solo enseña las condiciones de cada línea.
 */
async function leerMantenimiento(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  o: {
    companyId: string;
    contratoId: string;
    contrato: Fila | null;
    lineasDeEsta: string[] | null;
    customerId: string | null;
  },
): Promise<MantParte> {
  const ct = o.contrato;
  if (!ct) return { tipo: "nada" };
  try {
    const { leerLineasMantContrato } = await import("@/modules/mant-por-maquina/datos");
    const lineas = await leerLineasMantContrato(admin, o.contratoId);
    if (lineas && caminoMantenimiento(lineas) === "por_maquina") {
      const deEsta = o.lineasDeEsta ? lineas.filter((l) => o.lineasDeEsta!.includes(l.id)) : lineas;
      const { data: nombres } = await admin
        .from("contract_items")
        .select("id, product_name_snapshot")
        .eq("contract_id", o.contratoId)
        .eq("company_id", o.companyId);
      const nombre = new Map<string, string>(
        ((nombres ?? []) as Array<{ id: string; product_name_snapshot: string | null }>).map((r) => [
          r.id,
          r.product_name_snapshot ?? "Equipo",
        ]),
      );
      return {
        tipo: "por_maquina",
        lineas: deEsta.map((l) => ({
          id: l.id,
          nombre: nombre.get(l.id) ?? "Equipo",
          texto: textoCondiciones(condicionesDeLinea(l)) ?? "Sin condiciones de mantenimiento",
        })),
      };
    }
  } catch (e) {
    console.error("[parte] mantenimiento por máquina:", e);
  }

  const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  if (ct.maintenance_included) {
    // Mismos valores por defecto que la ventana del clásico.
    return {
      tipo: "por_contrato",
      periodicidad: num(ct.maintenance_periodicity_months) ?? 6,
      meses: num(ct.maintenance_months_included) ?? num(ct.duration_months) ?? 12,
    };
  }

  // Sin mantenimiento: la oferta de plan con las condiciones de hoy (no en
  // alquiler activo; hace falta cliente y algún plan).
  const alquilerActivo = ct.plan_type === "rental" && ct.status !== "completed" && ct.status !== "cancelled";
  if (alquilerActivo || !o.customerId) return { tipo: "nada" };
  try {
    const { listMaintenancePlans } = await import("@/modules/maintenance-plans/actions");
    const planes = await listMaintenancePlans();
    return planes.length > 0 ? { tipo: "oferta", planes } : { tipo: "nada" };
  } catch {
    return { tipo: "nada" };
  }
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
    // Regla única de la furgoneta (M5), la misma que stockParaCierreAction.
    const { furgonetaDeTecnico } = await import("@/modules/warehouses/furgoneta-tecnico");
    const furgonetaId = await furgonetaDeTecnico(admin, o.companyId, [o.installerId]);
    const principalId = almacenPrincipal({ sourceWarehouseId: o.sourceWarehouseId, furgonetaTecnicoId: furgonetaId });
    if (!principalId) return { principal: null, hay: {} };
    const { data: wh } = await admin
      .from("warehouses")
      .select("id, name, kind, assigned_user_id")
      .eq("id", principalId)
      .eq("company_id", o.companyId)
      .maybeSingle();
    if (!wh) return { principal: null, hay: {} };
    let hay: Record<string, number> = {};
    const ids = Array.from(new Set(o.productIds.filter(Boolean)));
    if (ids.length > 0) {
      // Con el stock de la única variante con stock de cada gama (I4), la
      // misma regla con la que descuenta el cierre.
      const { variantesDeGamas, idsConVariantes } = await import("@/modules/warehouses/stock-variantes-servidor");
      const { stockConVariantes } = await import("@/modules/warehouses/stock-variantes");
      const variantesDe = await variantesDeGamas(admin, o.companyId, ids);
      const { data: st } = await admin
        .from("warehouse_stock")
        .select("product_id, quantity")
        .eq("company_id", o.companyId)
        .eq("warehouse_id", principalId)
        .eq("state", "new")
        .in("product_id", idsConVariantes(ids, variantesDe));
      const porProducto: Record<string, number> = {};
      for (const r of (st ?? []) as Array<{ product_id: string; quantity: number }>) {
        porProducto[r.product_id] = (porProducto[r.product_id] ?? 0) + Math.max(0, Number(r.quantity) || 0);
      }
      hay = stockConVariantes(porProducto, variantesDe, ids);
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
