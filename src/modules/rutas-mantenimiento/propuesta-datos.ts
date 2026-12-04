import "server-only";

// Lecturas y cálculo de la propuesta de rutas (fase 2 de
// docs/DISENO_RUTAS_MANTENIMIENTO.md). Cliente admin SIEMPRE con `company_id`
// de la sesión (lo pasa la página o la acción). Sin "use server": no debe ser
// invocable desde el navegador.

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { claveDiaMadrid, inicioDiaMadridUtc } from "@/modules/scheduling/fechas-madrid";
import { cargarVisitasCandidatas, enTramos, nombreCliente } from "./datos";
import { agruparEnParadas } from "./logica";
import {
  MINUTOS_TRABAJO_OCUPADO,
  PARAMETROS_POR_DEFECTO,
  centroidesPorCp,
  diaSemana,
  jornadaPorDia,
  normalizarParametros,
  paradaAPlan,
  planificarRutas,
  sumarDias,
  ventanaParada,
  type ParadaPlan,
  type ParametrosRuta,
  type Punto,
  type ResultadoPlan,
  type TecnicoPlan,
} from "./propuesta-logica";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const ESTADOS_PROPUESTA = ["borrador", "aplicada", "deshecha", "descartada"] as const;
export type EstadoPropuesta = (typeof ESTADOS_PROPUESTA)[number];

/** Mensaje cuando aún no está aplicada la migración de la fase 2. */
export const FALTA_MIGRACION =
  "Falta aplicar la migración 20261205070000_rutas_mantenimiento.sql para guardar propuestas de ruta.";

/** ¿El error de PostgREST es «la tabla o columna no existe»? */
export function esFaltaEsquema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const m = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST205" ||
    error.code === "PGRST204" ||
    m.includes("does not exist") ||
    m.includes("could not find")
  );
}

// ---------------------------------------------------------------------------
// Ajustes de la empresa
// ---------------------------------------------------------------------------

export interface AjustesRutas {
  params: ParametrosRuta;
  businessHours: Record<string, { open?: string | null; close?: string | null } | null>;
  /** false = la migración aún no está aplicada (se usan los valores por defecto). */
  conColumnas: boolean;
}

export async function leerAjustesRutas(admin: Admin, companyId: string): Promise<AjustesRutas> {
  const r = await admin
    .from("company_settings")
    .select(
      "business_hours, rutas_mant_adelanto_dias, rutas_mant_retraso_dias, rutas_mant_jornada_min, rutas_mant_minutos_visita, rutas_mant_velocidad_kmh, rutas_mant_factor_carretera",
    )
    .eq("company_id", companyId)
    .maybeSingle();
  if (!r.error) {
    const cs = (r.data ?? {}) as Record<string, unknown>;
    return {
      params: normalizarParametros({
        adelantoDias: cs.rutas_mant_adelanto_dias,
        retrasoDias: cs.rutas_mant_retraso_dias,
        jornadaMin: cs.rutas_mant_jornada_min,
        minutosVisita: cs.rutas_mant_minutos_visita,
        velocidadKmh: cs.rutas_mant_velocidad_kmh,
        factorCarretera: cs.rutas_mant_factor_carretera,
      }),
      businessHours: (cs.business_hours as AjustesRutas["businessHours"]) ?? {},
      conColumnas: true,
    };
  }
  const { data } = await admin.from("company_settings").select("business_hours").eq("company_id", companyId).maybeSingle();
  return {
    params: { ...PARAMETROS_POR_DEFECTO },
    businessHours: ((data as { business_hours?: AjustesRutas["businessHours"] } | null)?.business_hours ?? {}),
    conColumnas: false,
  };
}

// ---------------------------------------------------------------------------
// Cálculo
// ---------------------------------------------------------------------------

export interface EntradaCalculo {
  desde: string;
  hastaExclusiva: string;
  tecnicos: string[];
  params: ParametrosRuta;
  fijadas?: { clave: string; tecnico: string; fecha: string }[];
  excluidas?: string[];
}

export interface CalculoPropuesta {
  paradas: ParadaPlan[];
  resultado: ResultadoPlan;
  /** Foto de cada visita al calcular: id → estado, fecha y técnico. */
  previas: Map<string, { status: string; scheduled_at: string; technician_user_id: string | null; dia: string }>;
  bases: Record<string, Punto | null>;
  hoy: string;
}

/** Base de salida: casa del técnico; si no, el primer almacén fijo de la empresa con coordenadas. */
async function basesDeTecnicos(admin: Admin, companyId: string, ids: string[]): Promise<Record<string, Punto | null>> {
  const out: Record<string, Punto | null> = {};
  if (ids.length === 0) return out;
  const { data: perfiles, error } = await admin
    .from("user_profiles")
    .select("user_id, home_latitude, home_longitude")
    .eq("company_id", companyId)
    .in("user_id", ids);
  if (error) throw new Error(error.message);
  const { data: almacenes } = await admin
    .from("warehouses")
    .select("id, name, latitude, longitude")
    .eq("company_id", companyId)
    .in("kind", ["main", "secondary"])
    .eq("is_active", true)
    .is("deleted_at", null)
    .not("latitude", "is", null)
    .not("longitude", "is", null)
    .order("kind")
    .order("name");
  const alm = ((almacenes ?? []) as { latitude: number; longitude: number }[])[0];
  const almacen = alm ? { lat: Number(alm.latitude), lng: Number(alm.longitude) } : null;
  const casa = new Map(
    ((perfiles ?? []) as { user_id: string; home_latitude: number | null; home_longitude: number | null }[]).map((p) => [
      p.user_id,
      p.home_latitude != null && p.home_longitude != null ? { lat: Number(p.home_latitude), lng: Number(p.home_longitude) } : null,
    ]),
  );
  for (const id of ids) out[id] = casa.get(id) ?? almacen;
  return out;
}

export async function calcularPropuesta(companyId: string, entrada: EntradaCalculo): Promise<CalculoPropuesta> {
  const admin = createAdminClient() as Admin;
  const params = entrada.params;
  const { zonas, visitas, hoy } = await cargarVisitasCandidatas(companyId, {
    desde: entrada.desde,
    hastaExclusiva: entrada.hastaExclusiva,
    tecnico: null,
  });
  const primerDia = sumarDias(hoy, 1);
  const paradasFase1 = agruparEnParadas(visitas, hoy);

  // Coordenada aproximada por CP (§6.2): media de las direcciones de la
  // empresa con ese CP que sí tienen coordenadas. Solo en memoria.
  const cpsSinPunto = [
    ...new Set(visitas.filter((v) => v.lat == null && v.postal_code).map((v) => (v.postal_code ?? "").trim())),
  ].filter(Boolean);
  const conPunto = await enTramos(cpsSinPunto, (tramo) =>
    fetchAllRows<{ id: string; postal_code: string | null; latitude: number | null; longitude: number | null }>(
      (from, to) =>
        admin
          .from("addresses")
          .select("id, postal_code, latitude, longitude")
          .eq("company_id", companyId)
          .in("postal_code", tramo)
          .is("deleted_at", null)
          .not("latitude", "is", null)
          .not("longitude", "is", null)
          .order("id")
          .range(from, to),
      { label: "rutas-mant:centroides" },
    ),
  );
  const centroides = centroidesPorCp(
    conPunto.map((d) => ({ postal_code: d.postal_code, lat: d.latitude != null ? Number(d.latitude) : null, lng: d.longitude != null ? Number(d.longitude) : null })),
  );
  const paradas = paradasFase1.map((p) => paradaAPlan(p, zonas, centroides));

  // Técnicos: base, horario y jornada por día.
  const tecIds = [...new Set(entrada.tecnicos)].sort();
  const ajustes = await leerAjustesRutas(admin, companyId);
  const bases = await basesDeTecnicos(admin, companyId, tecIds);
  const horarios =
    tecIds.length === 0
      ? []
      : (((
          await admin
            .from("user_work_schedules")
            .select("user_id, day_of_week, starts_at, ends_at, break_minutes")
            .eq("company_id", companyId)
            .in("user_id", tecIds)
        ).data ?? []) as {
          user_id: string;
          day_of_week: number;
          starts_at: string | null;
          ends_at: string | null;
          break_minutes: number | null;
        }[]);
  const tecnicos: TecnicoPlan[] = tecIds.map((id) => ({
    id,
    base: bases[id] ?? null,
    jornadaPorDia: jornadaPorDia(
      horarios.filter((h) => h.user_id === id),
      ajustes.businessHours,
      params.jornadaMin,
    ),
  }));

  // Horizonte: del primer día al último día posible de cualquier parada.
  let ultimo = primerDia;
  for (const p of paradas) {
    const v = ventanaParada(p.vencimiento, primerDia, params);
    if (v.hasta > ultimo) ultimo = v.hasta;
    if (p.fechaFija && p.fechaFija > ultimo) ultimo = p.fechaFija;
  }
  for (const f of entrada.fijadas ?? []) if (f.fecha > ultimo) ultimo = f.fecha;
  const finExclusivo = sumarDias(ultimo, 1);

  // Festivos no laborables (de la empresa o nacionales).
  const { data: fest } = await admin
    .from("holidays")
    .select("holiday_date, is_workable")
    .or(`company_id.eq.${companyId},company_id.is.null`)
    .gte("holiday_date", primerDia)
    .lt("holiday_date", finExclusivo);
  const festivos = ((fest ?? []) as { holiday_date: string; is_workable: boolean }[])
    .filter((h) => !h.is_workable)
    .map((h) => h.holiday_date);

  // Lo que los técnicos ya tienen: mantenimientos que NO entran en la
  // propuesta y eventos de agenda que no son de mantenimiento.
  const candidatas = new Set(visitas.map((v) => v.id));
  const ocupadoMin: Record<string, number> = {};
  if (tecIds.length > 0) {
    const ocupadas = await fetchAllRows<{ id: string; technician_user_id: string; scheduled_at: string }>(
      (from, to) =>
        admin
          .from("maintenance_jobs")
          .select("id, technician_user_id, scheduled_at")
          .eq("company_id", companyId)
          .in("technician_user_id", tecIds)
          .in("status", ["preprogrammed", "scheduled", "in_progress"])
          .gte("scheduled_at", inicioDiaMadridUtc(primerDia))
          .lt("scheduled_at", inicioDiaMadridUtc(finExclusivo))
          .order("id")
          .range(from, to),
      { label: "rutas-mant:ocupadas" },
    );
    for (const j of ocupadas) {
      if (candidatas.has(j.id)) continue;
      const k = `${j.technician_user_id}|${claveDiaMadrid(j.scheduled_at)}`;
      ocupadoMin[k] = (ocupadoMin[k] ?? 0) + MINUTOS_TRABAJO_OCUPADO;
    }
    const eventos = await fetchAllRows<{
      id: string;
      assigned_user_id: string;
      starts_at: string;
      ends_at: string | null;
      all_day: boolean | null;
      status: string | null;
      subject_type: string | null;
    }>(
      (from, to) =>
        admin
          .from("agenda_events")
          .select("id, assigned_user_id, starts_at, ends_at, all_day, status, subject_type")
          .eq("company_id", companyId)
          .in("assigned_user_id", tecIds)
          .is("deleted_at", null)
          .gte("starts_at", inicioDiaMadridUtc(primerDia))
          .lt("starts_at", inicioDiaMadridUtc(finExclusivo))
          .order("id")
          .range(from, to),
      { label: "rutas-mant:agenda" },
    );
    const jornadaDe = new Map(tecnicos.map((t) => [t.id, t.jornadaPorDia]));
    for (const ev of eventos) {
      if (ev.subject_type === "maintenance") continue;
      if (ev.status === "cancelled" || ev.status === "no_show" || ev.status === "completed") continue;
      const dia = claveDiaMadrid(ev.starts_at);
      let min = MINUTOS_TRABAJO_OCUPADO;
      if (ev.all_day) min = jornadaDe.get(ev.assigned_user_id)?.[diaSemana(dia)] ?? params.jornadaMin;
      else if (ev.ends_at) {
        const d = Math.round((new Date(ev.ends_at).getTime() - new Date(ev.starts_at).getTime()) / 60000);
        if (Number.isFinite(d) && d > 0) min = d;
      }
      const k = `${ev.assigned_user_id}|${dia}`;
      ocupadoMin[k] = (ocupadoMin[k] ?? 0) + min;
    }
  }

  const resultado = planificarRutas({
    paradas,
    tecnicos,
    ocupadoMin,
    festivos,
    primerDia,
    params,
    fijadas: entrada.fijadas,
    excluidas: entrada.excluidas,
  });

  const previas = new Map(
    visitas.map((v) => [v.id, { status: v.status, scheduled_at: v.scheduled_at, technician_user_id: v.technician_user_id, dia: v.dia }]),
  );
  return { paradas, resultado, previas, bases, hoy };
}

/** Filas de `rutas_mant_paradas` (una por visita) a partir del cálculo. */
export function filasDeCalculo(
  companyId: string,
  propuestaId: string,
  calc: CalculoPropuesta,
): Record<string, unknown>[] {
  const coloc = new Map(calc.resultado.colocadas.map((c) => [c.clave, c]));
  const noCabe = new Map(calc.resultado.noCaben.map((n) => [n.clave, n.motivo]));
  const excluidas = new Set(calc.resultado.excluidas);
  const filas: Record<string, unknown>[] = [];
  for (const p of calc.paradas) {
    const c = coloc.get(p.clave);
    for (const id of p.visitaIds) {
      const prev = calc.previas.get(id);
      filas.push({
        company_id: companyId,
        propuesta_id: propuestaId,
        maintenance_job_id: id,
        parada_clave: p.clave,
        customer_id: p.customerId,
        address_id: p.addressId,
        service_zone_id: p.zonaId,
        grupo_nombre: p.grupoNombre,
        cp: p.cp || null,
        municipio_clave: p.municipio || null,
        lat: p.punto?.lat ?? null,
        lng: p.punto?.lng ?? null,
        aproximada: p.aproximada,
        vencimiento: p.vencimiento,
        technician_user_id: c?.tecnico ?? null,
        fecha: c?.fecha ?? null,
        franja: c?.franja ?? null,
        orden: c?.orden ?? null,
        km_desde_anterior: c?.kmDesdeAnterior ?? null,
        minutos_desplazamiento: c?.minutosDesplazamiento ?? null,
        fijada: c?.fijada ?? false,
        excluida: excluidas.has(p.clave),
        fecha_fija: !!p.fechaFija,
        motivo: c ? null : excluidas.has(p.clave) ? "Quitada de la propuesta" : (noCabe.get(p.clave) ?? null),
        scheduled_at_previo: prev?.scheduled_at ?? null,
        technician_previo: prev?.technician_user_id ?? null,
        status_previo: prev?.status ?? null,
      });
    }
  }
  return filas;
}

// ---------------------------------------------------------------------------
// Vista
// ---------------------------------------------------------------------------

export interface PropuestaCabecera {
  id: string;
  estado: EstadoPropuesta;
  periodo_desde: string;
  periodo_hasta: string;
  parametros: {
    params?: Partial<ParametrosRuta>;
    tecnicos?: string[];
    bases?: Record<string, Punto | null>;
  };
  aplicada_at: string | null;
  created_at: string;
}

export interface FilaVista {
  id: string;
  maintenance_job_id: string;
  parada_clave: string;
  customer_id: string | null;
  grupo_nombre: string | null;
  cp: string | null;
  municipio_clave: string | null;
  lat: number | null;
  lng: number | null;
  aproximada: boolean;
  vencimiento: string;
  technician_user_id: string | null;
  fecha: string | null;
  franja: "manana" | "tarde" | null;
  orden: number | null;
  km_desde_anterior: number | null;
  minutos_desplazamiento: number | null;
  fijada: boolean;
  excluida: boolean;
  fecha_fija: boolean;
  motivo: string | null;
  scheduled_at_previo: string | null;
  technician_previo: string | null;
  status_previo: string | null;
  resultado: string | null;
  scheduled_at_aplicado: string | null;
  technician_aplicado: string | null;
  aplicada_at: string | null;
}

export const COLUMNAS_FILA =
  "id, maintenance_job_id, parada_clave, customer_id, grupo_nombre, cp, municipio_clave, lat, lng, aproximada, vencimiento, technician_user_id, fecha, franja, orden, km_desde_anterior, minutos_desplazamiento, fijada, excluida, fecha_fija, motivo, scheduled_at_previo, technician_previo, status_previo, resultado, scheduled_at_aplicado, technician_aplicado, aplicada_at";

export async function leerFilas(admin: Admin, companyId: string, propuestaId: string): Promise<FilaVista[]> {
  const filas = await fetchAllRows<FilaVista>(
    (from, to) =>
      admin
        .from("rutas_mant_paradas")
        .select(COLUMNAS_FILA)
        .eq("company_id", companyId)
        .eq("propuesta_id", propuestaId)
        .order("id")
        .range(from, to),
    { label: "rutas-mant:filas-propuesta" },
  );
  return filas.map((f) => ({
    ...f,
    lat: f.lat != null ? Number(f.lat) : null,
    lng: f.lng != null ? Number(f.lng) : null,
    km_desde_anterior: f.km_desde_anterior != null ? Number(f.km_desde_anterior) : null,
  }));
}

export interface DatosPropuesta {
  migracion: boolean;
  /** Borrador abierto (como mucho uno por empresa). */
  borrador: PropuestaCabecera | null;
  /** Última aplicada (para «Deshacer» durante DIAS_DESHACER). */
  ultimaAplicada: PropuestaCabecera | null;
  filas: FilaVista[];
  clientes: Record<string, string>;
  tecnicos: Record<string, string>;
  ajustes: AjustesRutas;
  /** Usuarios con rol de técnico (installer): los marcados por defecto al proponer. */
  instaladoresRol: string[];
}

export async function cargarPropuestaVista(companyId: string): Promise<DatosPropuesta> {
  const admin = createAdminClient() as Admin;
  const ajustes = await leerAjustesRutas(admin, companyId);
  const vacio: DatosPropuesta = {
    migracion: false,
    borrador: null,
    ultimaAplicada: null,
    filas: [],
    clientes: {},
    tecnicos: {},
    ajustes,
    instaladoresRol: [],
  };
  const { data: roles } = await admin
    .from("user_roles")
    .select("user_id")
    .eq("company_id", companyId)
    .eq("role_key", "installer")
    .is("revoked_at", null);
  vacio.instaladoresRol = [...new Set(((roles ?? []) as { user_id: string }[]).map((r) => r.user_id))];
  const cab = "id, estado, periodo_desde, periodo_hasta, parametros, aplicada_at, created_at";
  const b = await admin
    .from("rutas_mant_propuestas")
    .select(cab)
    .eq("company_id", companyId)
    .eq("estado", "borrador")
    .maybeSingle();
  if (b.error) {
    if (esFaltaEsquema(b.error)) return vacio;
    throw new Error(b.error.message);
  }
  const a = await admin
    .from("rutas_mant_propuestas")
    .select(cab)
    .eq("company_id", companyId)
    .eq("estado", "aplicada")
    .order("aplicada_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (a.error) throw new Error(a.error.message);

  const borrador = (b.data ?? null) as PropuestaCabecera | null;
  const ultimaAplicada = (a.data ?? null) as PropuestaCabecera | null;
  const filas = borrador ? await leerFilas(admin, companyId, borrador.id) : [];

  const clienteIds = [...new Set(filas.map((f) => f.customer_id).filter((x): x is string => !!x))];
  const clientes: Record<string, string> = {};
  type FilaCliente = Parameters<typeof nombreCliente>[0] & { id: string };
  const filasCli = await enTramos<FilaCliente>(clienteIds, async (tramo) => {
    const { data, error } = await admin
      .from("customers")
      .select("id, party_kind, legal_name, trade_name, first_name, last_name")
      .eq("company_id", companyId)
      .in("id", tramo);
    if (error) throw new Error(error.message);
    return (data ?? []) as FilaCliente[];
  });
  for (const c of filasCli) clientes[c.id] = nombreCliente(c);

  const tecIds = [
    ...new Set(
      [...filas.flatMap((f) => [f.technician_user_id, f.technician_previo]), ...(borrador?.parametros?.tecnicos ?? [])].filter(
        (x): x is string => !!x,
      ),
    ),
  ];
  const tecnicos: Record<string, string> = {};
  if (tecIds.length > 0) {
    const { data } = await admin
      .from("user_profiles")
      .select("user_id, full_name")
      .eq("company_id", companyId)
      .in("user_id", tecIds);
    for (const t of (data ?? []) as Array<{ user_id: string; full_name: string | null }>) tecnicos[t.user_id] = t.full_name ?? "—";
  }

  return { ...vacio, migracion: true, borrador, ultimaAplicada, filas, clientes, tecnicos };
}
