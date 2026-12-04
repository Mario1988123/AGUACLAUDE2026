import "server-only";

// Lecturas del planificador de rutas de mantenimiento (fase 1). Cliente admin
// SIEMPRE con `company_id` de la sesión: lo pasa la página, que lo saca de
// requireSession(). Sin "use server": no debe ser invocable desde el navegador.

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { claveDiaMadrid, inicioDiaMadridUtc } from "@/modules/scheduling/fechas-madrid";
import { esAproximada } from "@/modules/addresses/geocodificacion-logica";
import {
  agruparEnParadas,
  contarSinVisitaPorGrupo,
  esCandidata,
  resumirPorZonas,
  type ResumenRutas,
  type VisitaRuta,
  type ZonaServicio,
} from "./logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/** Estados de una visita que sigue pendiente (no cerrada). */
const ESTADOS_ABIERTOS = ["pending", "preprogrammed", "needs_callback", "scheduled", "in_progress", "rescheduled"];

const TRAMO_IN = 200;

interface Direccion {
  id: string;
  customer_id: string | null;
  postal_code: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  is_primary: boolean | null;
  geo_precision: string | null;
}

export interface DatosPlanificador {
  resumen: ResumenRutas;
  /** Nombre por técnico (para pintar el técnico actual de cada visita). */
  tecnicos: Record<string, string>;
  /** Visitas «Cliente pidió llamada» del periodo: van aparte (cola por confirmar). */
  pideLlamada: number;
  /** Clientes con equipo activo y sin visita pendiente, por clave de grupo. */
  sinVisitaPorGrupo: Record<string, number>;
  sinVisitaTotal: number;
  hayZonas: boolean;
}

export async function enTramos<T>(ids: string[], leer: (tramo: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += TRAMO_IN) {
    out.push(...(await leer(ids.slice(i, i + TRAMO_IN))));
  }
  return out;
}

async function direccionesDeClientes(admin: Admin, companyId: string, customerIds: string[]): Promise<Direccion[]> {
  return enTramos(customerIds, async (tramo) => {
    const filas = await fetchAllRows<Direccion>(
      (from, to) =>
        admin
          .from("addresses")
          .select("id, customer_id, postal_code, city, latitude, longitude, is_primary, geo_precision")
          .eq("company_id", companyId)
          .in("customer_id", tramo)
          .is("deleted_at", null)
          .order("id")
          .range(from, to),
      { label: "rutas-mant:direcciones" },
    );
    return filas;
  });
}

async function direccionesPorId(admin: Admin, companyId: string, ids: string[]): Promise<Direccion[]> {
  return enTramos(ids, async (tramo) => {
    const { data, error } = await admin
      .from("addresses")
      .select("id, customer_id, postal_code, city, latitude, longitude, is_primary, geo_precision")
      .eq("company_id", companyId)
      .in("id", tramo)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    return (data ?? []) as Direccion[];
  });
}

/** Principal del cliente: is_primary primero (mismo criterio que la ficha de la visita). */
function principalPorCliente(dirs: Direccion[]): Map<string, Direccion> {
  const m = new Map<string, Direccion>();
  const ordenadas = [...dirs].sort(
    (a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)) || a.id.localeCompare(b.id),
  );
  for (const d of ordenadas) {
    if (d.customer_id && !m.has(d.customer_id)) m.set(d.customer_id, d);
  }
  return m;
}

export function nombreCliente(c: {
  party_kind: string | null;
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
}): string {
  return c.party_kind === "company"
    ? c.trade_name || c.legal_name || "Sin nombre"
    : `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || "Sin nombre";
}

/** Zonas de la empresa; con el técnico habitual si la columna ya existe (migración de la fase 2). */
export async function leerZonas(admin: Admin, companyId: string): Promise<ZonaServicio[]> {
  const conTecnico = await admin
    .from("service_zones")
    .select("id, name, postal_prefixes, weekdays, active, technician_user_id")
    .eq("company_id", companyId);
  let data = conTecnico.data;
  if (conTecnico.error) {
    // Sin la migración 20261205070000 aún aplicada: sin técnico habitual.
    const sin = await admin
      .from("service_zones")
      .select("id, name, postal_prefixes, weekdays, active")
      .eq("company_id", companyId);
    if (sin.error) throw new Error(sin.error.message);
    data = sin.data;
  }
  return ((data ?? []) as ZonaServicio[]).filter((z) => z.active !== false);
}

export interface CandidatasCargadas {
  zonas: ZonaServicio[];
  visitas: VisitaRuta[];
  pideLlamada: number;
  hoy: string;
}

/**
 * Visitas candidatas del periodo ya resueltas con su dirección (fase 1, y
 * entrada del cálculo de la fase 2). Dirección: job.address_id →
 * equipo.address_id → principal del cliente.
 */
export async function cargarVisitasCandidatas(
  companyId: string,
  opts: { desde: string; hastaExclusiva: string; tecnico: string | null },
): Promise<CandidatasCargadas> {
  const admin = createAdminClient() as Admin;
  const hoy = claveDiaMadrid(new Date());
  const periodo = { desde: opts.desde, hastaExclusiva: opts.hastaExclusiva };

  // 1) Zonas de la empresa (puede no haber ninguna).
  const zonas = await leerZonas(admin, companyId);

  // 2) Visitas abiertas hasta el final del periodo (las atrasadas entran siempre).
  type Job = {
    id: string;
    status: string;
    kind: string | null;
    customer_id: string;
    customer_equipment_id: string | null;
    address_id: string | null;
    technician_user_id: string | null;
    scheduled_at: string;
    customer_reminder_sent_at: string | null;
    confirmed_at: string | null;
    customer_called_at: string | null;
  };
  const jobs = await fetchAllRows<Job>(
    (from, to) =>
      admin
        .from("maintenance_jobs")
        .select(
          "id, status, kind, customer_id, customer_equipment_id, address_id, technician_user_id, scheduled_at, customer_reminder_sent_at, confirmed_at, customer_called_at",
        )
        .eq("company_id", companyId)
        .in("status", ["preprogrammed", "scheduled", "needs_callback"])
        .not("scheduled_at", "is", null)
        .lt("scheduled_at", inicioDiaMadridUtc(opts.hastaExclusiva))
        .order("scheduled_at", { ascending: true })
        .order("id")
        .range(from, to),
    { label: "rutas-mant:visitas" },
  );

  let pideLlamada = 0;
  const candidatas: (Job & { dia: string })[] = [];
  for (const j of jobs) {
    const dia = claveDiaMadrid(j.scheduled_at);
    if (j.status === "needs_callback") {
      if (dia >= periodo.desde || dia < hoy) pideLlamada += 1;
      continue;
    }
    if (!esCandidata({ status: j.status, technician_user_id: j.technician_user_id, dia }, periodo, hoy)) continue;
    if (opts.tecnico === "sin" && j.technician_user_id) continue;
    if (opts.tecnico && opts.tecnico !== "sin" && j.technician_user_id !== opts.tecnico) continue;
    candidatas.push({ ...j, dia });
  }

  // 3) Dirección de cada visita: job.address_id → equipo.address_id → principal del cliente.
  const equipoIds = [
    ...new Set(candidatas.filter((c) => !c.address_id && c.customer_equipment_id).map((c) => c.customer_equipment_id!)),
  ];
  const equipos = await enTramos(equipoIds, async (tramo) => {
    const { data, error } = await admin
      .from("customer_equipment")
      .select("id, address_id")
      .eq("company_id", companyId)
      .in("id", tramo);
    if (error) throw new Error(error.message);
    return (data ?? []) as { id: string; address_id: string | null }[];
  });
  const dirEquipo = new Map(equipos.map((e) => [e.id, e.address_id]));

  const clienteIds = [...new Set(candidatas.map((c) => c.customer_id))];
  const dirs = await direccionesDeClientes(admin, companyId, clienteIds);
  const porId = new Map(dirs.map((d) => [d.id, d]));
  const pedidas = new Set<string>();
  for (const c of candidatas) {
    const id = c.address_id ?? (c.customer_equipment_id ? dirEquipo.get(c.customer_equipment_id) : null);
    if (id && !porId.has(id)) pedidas.add(id);
  }
  for (const d of await direccionesPorId(admin, companyId, [...pedidas])) porId.set(d.id, d);
  const principal = principalPorCliente(dirs);

  // 4) Nombres de cliente.
  const clientes = await enTramos(clienteIds, async (tramo) => {
    const { data, error } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .eq("company_id", companyId)
      .in("id", tramo);
    if (error) throw new Error(error.message);
    return (data ?? []) as Array<{
      id: string;
      party_kind: string | null;
      legal_name: string | null;
      trade_name: string | null;
      first_name: string | null;
      last_name: string | null;
    }>;
  });
  const nombre = new Map(clientes.map((c) => [c.id, nombreCliente(c)]));

  const visitas: VisitaRuta[] = candidatas.map((c) => {
    const idDir = c.address_id ?? (c.customer_equipment_id ? dirEquipo.get(c.customer_equipment_id) : null) ?? null;
    const dir = (idDir ? porId.get(idDir) : null) ?? principal.get(c.customer_id) ?? null;
    const lat = dir?.latitude != null ? Number(dir.latitude) : null;
    const lng = dir?.longitude != null ? Number(dir.longitude) : null;
    return {
      id: c.id,
      customer_id: c.customer_id,
      cliente: nombre.get(c.customer_id) ?? "—",
      address_id: dir?.id ?? null,
      postal_code: dir?.postal_code ?? null,
      city: dir?.city ?? null,
      tiene_coordenadas: lat != null && lng != null,
      coordenadas_aproximadas: lat != null && esAproximada(dir?.geo_precision),
      correo_pedido_at: c.customer_reminder_sent_at ?? null,
      scheduled_at: c.scheduled_at,
      dia: c.dia,
      status: c.status,
      kind: c.kind,
      technician_user_id: c.technician_user_id,
      customer_equipment_id: c.customer_equipment_id,
      lat,
      lng,
      // Confirmada, hablada o elegida por el cliente (la reprogramación
      // pública marca customer_called_at): esa fecha no se mueve.
      fecha_fija: c.status === "scheduled" || !!c.confirmed_at || !!c.customer_called_at,
    };
  });

  return { zonas, visitas, pideLlamada, hoy };
}

export async function cargarPlanificador(
  companyId: string,
  opts: { desde: string; hastaExclusiva: string; tecnico: string | null },
): Promise<DatosPlanificador> {
  const admin = createAdminClient() as Admin;
  const periodo = { desde: opts.desde, hastaExclusiva: opts.hastaExclusiva };
  const { zonas, visitas, pideLlamada, hoy } = await cargarVisitasCandidatas(companyId, opts);

  const paradas = agruparEnParadas(visitas, hoy);
  const resumen = resumirPorZonas(paradas, zonas, periodo);

  const tecIds = [...new Set(visitas.map((v) => v.technician_user_id).filter((x): x is string => !!x))];
  const tecnicos: Record<string, string> = {};
  if (tecIds.length > 0) {
    const { data } = await admin
      .from("user_profiles")
      .select("user_id, full_name")
      .eq("company_id", companyId)
      .in("user_id", tecIds);
    for (const t of (data ?? []) as Array<{ user_id: string; full_name: string | null }>) {
      tecnicos[t.user_id] = t.full_name ?? "—";
    }
  }

  // 5) Pie: clientes con equipo activo y sin ninguna visita pendiente (solo lectura).
  let sinVisitaPorGrupo: Record<string, number> = {};
  let sinVisitaTotal = 0;
  try {
    const [equiposActivos, abiertas] = await Promise.all([
      fetchAllRows<{ id: string; customer_id: string; address_id: string | null }>(
        (from, to) =>
          admin
            .from("customer_equipment")
            .select("id, customer_id, address_id")
            .eq("company_id", companyId)
            .eq("is_active", true)
            .order("id")
            .range(from, to),
        { label: "rutas-mant:equipos-activos" },
      ),
      fetchAllRows<{ id: string; customer_id: string }>(
        (from, to) =>
          admin
            .from("maintenance_jobs")
            .select("id, customer_id")
            .eq("company_id", companyId)
            .in("status", ESTADOS_ABIERTOS)
            .order("id")
            .range(from, to),
        { label: "rutas-mant:visitas-abiertas" },
      ),
    ]);
    const conVisita = new Set(abiertas.map((a) => a.customer_id));
    const sinVisita = equiposActivos.filter((e) => !conVisita.has(e.customer_id));
    const idsCli = [...new Set(sinVisita.map((e) => e.customer_id))];
    const dirsCli = await direccionesDeClientes(admin, companyId, idsCli);
    const dirPorId = new Map(dirsCli.map((d) => [d.id, d]));
    const princ = principalPorCliente(dirsCli);
    const filas = [...sinVisita]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((e) => {
        const d = (e.address_id ? dirPorId.get(e.address_id) : null) ?? princ.get(e.customer_id) ?? null;
        return {
          customer_id: e.customer_id,
          address_id: d?.id ?? null,
          postal_code: d?.postal_code ?? null,
          city: d?.city ?? null,
        };
      });
    const m = contarSinVisitaPorGrupo(filas, conVisita, zonas);
    sinVisitaPorGrupo = Object.fromEntries(m);
    sinVisitaTotal = [...m.values()].reduce((s, n) => s + n, 0);
  } catch (e) {
    // El pie es informativo: si falla, la pantalla sigue (y queda rastro).
    console.error("[rutas-mant] pie sin visita:", e);
  }

  return {
    resumen,
    tecnicos,
    pideLlamada,
    sinVisitaPorGrupo,
    sinVisitaTotal,
    hayZonas: zonas.length > 0,
  };
}
