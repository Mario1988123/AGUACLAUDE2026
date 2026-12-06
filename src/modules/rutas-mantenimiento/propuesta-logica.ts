/**
 * Planificador de rutas de mantenimiento · FASE 2 (docs/DISENO_RUTAS_MANTENIMIENTO.md §4.3, §5.2, §5.3).
 *
 * Lógica pura, sin BD ni servicios externos (nada de Google), para poder
 * probarla y para que la misma entrada dé SIEMPRE la misma propuesta.
 *
 * Decisiones de Mario (2026-12-04):
 *   · Ventana: hasta 45 días antes y 30 después del vencimiento.
 *   · Capacidad según el día y la distancia, no un número fijo de paradas: la
 *     jornada del técnico ese día (horario → horario comercial → jornada por
 *     defecto) menos lo que ya tiene, y cada parada cuesta su visita más el
 *     desplazamiento desde la anterior (línea recta × factor de carretera /
 *     velocidad media; sin coordenadas, un tiempo por defecto según CP,
 *     municipio o zona).
 *   · Reparto entre técnicos por carga (equilibrar).
 *   · Al aplicar, las visitas siguen «Por confirmar» hasta que confirma el
 *     cliente (esto lo hace la acción; aquí solo se calcula).
 */

import { haversineKm, nearestNeighborRoute } from "@/modules/routes/haversine";
import { claveMunicipio, grupoDeParada, normalizarCp, type Parada, type ZonaServicio } from "./logica";

// ---------------------------------------------------------------------------
// Parámetros [decide]
// ---------------------------------------------------------------------------

export interface ParametrosRuta {
  /** Días que se puede adelantar respecto al vencimiento (Mario: 45). */
  adelantoDias: number;
  /** Días que se puede retrasar respecto al vencimiento (Mario: 30). */
  retrasoDias: number;
  /** Jornada (min) si el técnico no tiene horario y la empresa no tiene horario comercial ese día. */
  jornadaMin: number;
  /** Minutos de una visita (primera máquina de la parada). */
  minutosVisita: number;
  /** Velocidad media para pasar km a minutos. */
  velocidadKmh: number;
  /** Línea recta → carretera (haversine.ts: la recta subestima ~30 %). */
  factorCarretera: number;
}

/**
 * [decide] Valores por defecto (los mismos que la migración pone en
 * company_settings.rutas_mant_*): jornada de 8 h, 40 min por visita (la
 * mediana del parte son 7 min, pero sin contar llegar, aparcar y hablar con
 * el cliente), 40 km/h de media mezclando pueblo y carretera, y ×1,3 de la
 * línea recta a la carretera.
 */
export const PARAMETROS_POR_DEFECTO: ParametrosRuta = {
  adelantoDias: 45,
  retrasoDias: 30,
  jornadaMin: 480,
  minutosVisita: 40,
  velocidadKmh: 40,
  factorCarretera: 1.3,
};

/** [decide] Cada máquina más de la misma parada (mantenimiento por máquina). */
export const MINUTOS_MAQUINA_EXTRA = 15;

/** [decide] Desplazamiento cuando falta alguna coordenada (ni real ni aproximada por CP). */
export const DESPLAZAMIENTO_SIN_COORDENADAS_MIN = {
  mismoCp: 10,
  mismoMunicipio: 15,
  mismaZona: 25,
  otro: 40,
} as const;

/** [decide] Trabajo ya puesto del técnico sin duración conocida (visita + llegar). */
export const MINUTOS_TRABAJO_OCUPADO = 60;

/**
 * [decide] Instalación programada sin cita de agenda (no hay configuración de
 * duración de instalación en la empresa): dos horas, las mismas que pone la
 * cita que se crea al programar una instalación.
 */
export const MINUTOS_INSTALACION_POR_DEFECTO = 120;

export interface EventoOcupacion {
  assigned_user_id: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean | null;
  status: string | null;
  subject_type: string | null;
  subject_id: string | null;
}

export interface InstalacionOcupacion {
  id: string;
  installer_user_id: string;
  scheduled_at: string;
  free_trial_id: string | null;
}

/**
 * Minutos ya ocupados por técnico y día («tecnico|AAAA-MM-DD»):
 *  - mantenimientos que no entran en la propuesta (MINUTOS_TRABAJO_OCUPADO);
 *  - citas de agenda que no son de mantenimiento, con su duración;
 *  - instalaciones programadas del técnico ese día SIEMPRE (Mario 2026-12-05:
 *    «pierde tiempo en la instalación»), salvo que ya cuente una cita de
 *    agenda enlazada a ella (subject installation = id, o free_trial = su
 *    prueba): así no se cuentan dos veces. Sin cita: duración por defecto.
 */
export function calcularOcupadoMin(a: {
  mantenimientos: { technician_user_id: string; scheduled_at: string }[];
  eventos: EventoOcupacion[];
  instalaciones: InstalacionOcupacion[];
  claveDia: (instante: string) => string;
  jornadaDe: (tecnicoId: string, dia: string) => number;
  minutosInstalacion?: number;
}): Record<string, number> {
  const ocupado: Record<string, number> = {};
  const sumar = (k: string, min: number) => {
    ocupado[k] = (ocupado[k] ?? 0) + min;
  };
  for (const j of a.mantenimientos) sumar(`${j.technician_user_id}|${a.claveDia(j.scheduled_at)}`, MINUTOS_TRABAJO_OCUPADO);
  const cubiertas = new Set<string>();
  for (const ev of a.eventos) {
    if (ev.subject_type === "maintenance") continue;
    if (ev.status === "cancelled" || ev.status === "no_show" || ev.status === "completed") continue;
    const dia = a.claveDia(ev.starts_at);
    let min = MINUTOS_TRABAJO_OCUPADO;
    if (ev.all_day) min = a.jornadaDe(ev.assigned_user_id, dia);
    else if (ev.ends_at) {
      const d = Math.round((new Date(ev.ends_at).getTime() - new Date(ev.starts_at).getTime()) / 60000);
      if (Number.isFinite(d) && d > 0) min = d;
    }
    sumar(`${ev.assigned_user_id}|${dia}`, min);
    if (ev.subject_id && (ev.subject_type === "installation" || ev.subject_type === "free_trial")) {
      cubiertas.add(`${ev.subject_type}:${ev.subject_id}`);
    }
  }
  const minInst = a.minutosInstalacion ?? MINUTOS_INSTALACION_POR_DEFECTO;
  for (const i of a.instalaciones) {
    if (cubiertas.has(`installation:${i.id}`)) continue;
    if (i.free_trial_id && cubiertas.has(`free_trial:${i.free_trial_id}`)) continue;
    sumar(`${i.installer_user_id}|${a.claveDia(i.scheduled_at)}`, minInst);
  }
  return ocupado;
}

/** Hora de cada franja al aplicar: la misma que la reprogramación pública (/m/[token]). */
export const HORA_FRANJA = { manana: 10, tarde: 16 } as const;

/** Días durante los que se puede deshacer una propuesta aplicada (diseño §5.3). */
export const DIAS_DESHACER = 7;

/** En el resumen previo se listan las visitas que se mueven más de esto. */
export const DIAS_AVISO_MOVIDA = 15;

/** Límites de los parámetros (los mismos que el CHECK de la migración). */
export const LIMITES_PARAMETROS: Record<keyof ParametrosRuta, [number, number]> = {
  adelantoDias: [0, 180],
  retrasoDias: [0, 180],
  jornadaMin: [60, 900],
  minutosVisita: [5, 480],
  velocidadKmh: [5, 120],
  factorCarretera: [1, 3],
};

/** Parámetros saneados: lo que falte o se salga de rango cae en el valor por defecto. */
export function normalizarParametros(p: Partial<Record<keyof ParametrosRuta, unknown>> | null | undefined): ParametrosRuta {
  const out = { ...PARAMETROS_POR_DEFECTO };
  for (const k of Object.keys(PARAMETROS_POR_DEFECTO) as (keyof ParametrosRuta)[]) {
    const v = Number(p?.[k]);
    const [min, max] = LIMITES_PARAMETROS[k];
    if (p?.[k] != null && Number.isFinite(v) && v >= min && v <= max) {
      out[k] = k === "factorCarretera" ? Math.round(v * 100) / 100 : Math.round(v);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Fechas (claves "YYYY-MM-DD")
// ---------------------------------------------------------------------------

function utc(clave: string): number {
  const [y = NaN, m = NaN, d = NaN] = clave.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function deUtc(t: number): string {
  const f = new Date(t);
  return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, "0")}-${String(f.getUTCDate()).padStart(2, "0")}`;
}

export function sumarDias(clave: string, n: number): string {
  return deUtc(utc(clave) + n * 86400000);
}

/** b − a en días. */
export function diasEntre(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/** Día de la semana, 0 = lunes (criterio de service_zones y user_work_schedules). */
export function diaSemana(clave: string): number {
  return (new Date(utc(clave)).getUTCDay() + 6) % 7;
}

/** "14-09" para los textos. */
export function fechaCortaClave(clave: string): string {
  const [, m, d] = clave.split("-");
  return `${d}-${m}`;
}

/**
 * Ventana de días posibles de una parada: [vencimiento − adelanto,
 * vencimiento + retraso], nunca antes de `primerDia` (mañana). Una atrasada
 * que ya se pasó de su retraso queda en [primerDia, primerDia + retraso]:
 * hay que hacerla cuanto antes, no descartarla.
 */
export function ventanaParada(
  vencimiento: string,
  primerDia: string,
  params: Pick<ParametrosRuta, "adelantoDias" | "retrasoDias">,
): { desde: string; hasta: string } {
  const bajo = sumarDias(vencimiento, -params.adelantoDias);
  const desde = bajo > primerDia ? bajo : primerDia;
  let hasta = sumarDias(vencimiento, params.retrasoDias);
  if (hasta < primerDia) hasta = sumarDias(primerDia, params.retrasoDias);
  return { desde, hasta };
}

// ---------------------------------------------------------------------------
// Jornada del técnico
// ---------------------------------------------------------------------------

const DIAS_BH = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function minutosDeHora(t: string | null | undefined): number | null {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  if (h == null || !Number.isFinite(h)) return null;
  return h * 60 + (Number.isFinite(m) ? (m as number) : 0);
}

/**
 * Minutos de trabajo por día de la semana (0 = lunes; null = no trabaja).
 * Mismo orden que availability.ts: horario del técnico (user_work_schedules,
 * menos el descanso) si tiene alguno; si no, el horario comercial de la
 * empresa (business_hours); si tampoco, de lunes a viernes con la jornada por
 * defecto. Un tramo sin horas → jornada por defecto.
 */
export function jornadaPorDia(
  horario: { day_of_week: number; starts_at: string | null; ends_at: string | null; break_minutes?: number | null }[],
  businessHours: Record<string, { open?: string | null; close?: string | null } | null> | null | undefined,
  jornadaDefecto: number,
): (number | null)[] {
  const out: (number | null)[] = [null, null, null, null, null, null, null];
  const desde = (ini: number | null, fin: number | null, descanso: number) => {
    if (ini == null || fin == null || fin <= ini) return jornadaDefecto;
    return Math.max(0, fin - ini - descanso);
  };
  if (horario.length > 0) {
    for (const h of horario) {
      if (h.day_of_week < 0 || h.day_of_week > 6) continue;
      out[h.day_of_week] = desde(minutosDeHora(h.starts_at), minutosDeHora(h.ends_at), h.break_minutes ?? 0);
    }
    return out;
  }
  const bh = businessHours ?? {};
  if (Object.keys(bh).length === 0) {
    for (let d = 0; d < 5; d++) out[d] = jornadaDefecto;
    return out;
  }
  for (let d = 0; d < 7; d++) {
    const v = bh[DIAS_BH[d]!];
    if (v) out[d] = desde(minutosDeHora(v.open), minutosDeHora(v.close), 0);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Paradas del plan
// ---------------------------------------------------------------------------

export interface Punto {
  lat: number;
  lng: number;
}

export interface ParadaPlan {
  clave: string;
  visitaIds: string[];
  customerId: string;
  addressId: string | null;
  zonaId: string | null;
  grupoNombre: string;
  /** Las paradas solo se juntan en un día con las de su misma zona; fuera de zona, entre sí. */
  pool: string;
  /** Días de la semana permitidos (zona); null = cualquier día laborable. */
  weekdays: number[] | null;
  cp: string;
  municipio: string;
  punto: Punto | null;
  /** El punto es aproximado (centro de calle o pueblo, o media de su CP). */
  aproximada: boolean;
  vencimiento: string;
  maquinas: number;
  /** Día que no se puede mover (confirmada o elegida por el cliente). */
  fechaFija: string | null;
  tecnicoPreferido: string | null;
  localizable: boolean;
}

/** Media de las coordenadas por CP (diseño §6.2). Solo en memoria: nunca se guarda en addresses. */
export function centroidesPorCp(dirs: { postal_code: string | null; lat: number | null; lng: number | null }[]): Map<string, Punto> {
  const suma = new Map<string, { lat: number; lng: number; n: number }>();
  for (const d of dirs) {
    const cp = normalizarCp(d.postal_code);
    if (!cp || d.lat == null || d.lng == null || !Number.isFinite(d.lat) || !Number.isFinite(d.lng)) continue;
    const s = suma.get(cp) ?? { lat: 0, lng: 0, n: 0 };
    s.lat += d.lat;
    s.lng += d.lng;
    s.n += 1;
    suma.set(cp, s);
  }
  const out = new Map<string, Punto>();
  for (const [cp, s] of suma) out.set(cp, { lat: s.lat / s.n, lng: s.lng / s.n });
  return out;
}

/**
 * Parada de la fase 1 → parada del plan. Las visitas traen sus coordenadas
 * (`lat`/`lng`) y si su fecha es fija; la zona sale de las reglas de §3.
 * Técnico preferido [decide]: el que ya tiene alguna de sus visitas; si no,
 * el habitual de la zona; si no, ninguno (reparto por carga).
 */
export function paradaAPlan(p: Parada, zonas: ZonaServicio[], centroides: Map<string, Punto>): ParadaPlan {
  const g = grupoDeParada(p, zonas);
  const visitas = [...p.visitas].sort((a, b) => a.dia.localeCompare(b.dia) || a.id.localeCompare(b.id));
  const conPunto = visitas.find((v) => v.lat != null && v.lng != null);
  const cp = normalizarCp(p.postal_code);
  let punto: Punto | null = null;
  let aproximada = false;
  if (conPunto) {
    punto = { lat: conPunto.lat as number, lng: conPunto.lng as number };
    aproximada = !!conPunto.coordenadas_aproximadas;
  } else if (cp && centroides.has(cp)) {
    punto = centroides.get(cp)!;
    aproximada = true;
  }
  const fija = visitas.find((v) => v.fecha_fija);
  const conTecnico = visitas.find((v) => v.technician_user_id);
  const weekdays = g.zona && (g.zona.weekdays ?? []).length > 0 ? [...(g.zona.weekdays ?? [])].sort((a, b) => a - b) : null;
  return {
    clave: p.clave,
    visitaIds: visitas.map((v) => v.id),
    customerId: p.customer_id,
    addressId: p.address_id,
    zonaId: g.zona?.id ?? null,
    grupoNombre: g.nombre,
    pool: g.zona ? `zona:${g.zona.id}` : "fuera",
    weekdays,
    cp,
    municipio: claveMunicipio(p.city),
    punto,
    aproximada,
    vencimiento: p.dia,
    maquinas: visitas.length,
    fechaFija: fija ? fija.dia : null,
    tecnicoPreferido: conTecnico?.technician_user_id ?? g.zona?.technician_user_id ?? null,
    localizable: g.tipo !== "sin_localizar",
  };
}

// ---------------------------------------------------------------------------
// Tiempos y orden de un día
// ---------------------------------------------------------------------------

export function minutosConduccion(km: number, params: Pick<ParametrosRuta, "factorCarretera" | "velocidadKmh">): number {
  return Math.ceil(((km * params.factorCarretera) / params.velocidadKmh) * 60);
}

export function minutosParada(maquinas: number, params: Pick<ParametrosRuta, "minutosVisita">): number {
  return params.minutosVisita + Math.max(0, maquinas - 1) * MINUTOS_MAQUINA_EXTRA;
}

type ParadaDia = Pick<ParadaPlan, "clave" | "punto" | "aproximada" | "cp" | "municipio" | "pool" | "maquinas">;

/** Minutos entre dos paradas cuando a alguna le falta el punto. */
export function minutosSinCoordenadas(a: Pick<ParadaDia, "cp" | "municipio" | "pool">, b: Pick<ParadaDia, "cp" | "municipio" | "pool">): number {
  if (a.cp && a.cp === b.cp) return DESPLAZAMIENTO_SIN_COORDENADAS_MIN.mismoCp;
  if (a.municipio && a.municipio === b.municipio) return DESPLAZAMIENTO_SIN_COORDENADAS_MIN.mismoMunicipio;
  if (a.pool !== "fuera" && a.pool === b.pool) return DESPLAZAMIENTO_SIN_COORDENADAS_MIN.mismaZona;
  return DESPLAZAMIENTO_SIN_COORDENADAS_MIN.otro;
}

export interface TramoDia {
  clave: string;
  /** Km en línea recta desde la anterior (o desde la base); null si falta algún punto. */
  kmDesdeAnterior: number | null;
  minutosDesplazamiento: number;
  /** Minuto de llegada desde el inicio de la jornada (para la franja). */
  llegadaMin: number;
}

export interface DiaOrdenado {
  tramos: TramoDia[];
  minutosVisitas: number;
  minutosDesplazamiento: number;
  /** Km en línea recta, incluida la vuelta a la base si se conoce. */
  km: number;
  /** Algún tramo usa un punto aproximado o un tiempo por defecto: los km son orientativos. */
  orientativo: boolean;
}

/**
 * Orden de las paradas de un día y su coste en minutos. Vecino más cercano
 * desde la base del técnico (si no tiene, desde la primera parada por clave;
 * nunca el «Centro de España» de team-actions.ts). Las paradas sin punto van
 * detrás de la última de su mismo CP, si no de su municipio, si no al final.
 * Con base conocida se cuenta también la vuelta.
 */
export function ordenarDia(base: Punto | null, paradas: ParadaDia[], params: ParametrosRuta): DiaOrdenado {
  const ordenadas = [...paradas].sort((a, b) => a.clave.localeCompare(b.clave));
  const conPunto = ordenadas.filter((p) => p.punto);
  const sinPunto = ordenadas.filter((p) => !p.punto);
  let secuencia: ParadaDia[] = [];
  if (conPunto.length > 0) {
    const inicio = base ?? conPunto[0]!.punto!;
    const r = nearestNeighborRoute(
      inicio,
      conPunto.map((p) => ({ id: p.clave, lat: p.punto!.lat, lng: p.punto!.lng })),
    );
    const porClave = new Map(conPunto.map((p) => [p.clave, p]));
    secuencia = r.ordered.map((x) => porClave.get(x.id)!);
  }
  for (const s of sinPunto) {
    let idx = -1;
    for (let i = secuencia.length - 1; i >= 0; i--) if (secuencia[i]!.cp && secuencia[i]!.cp === s.cp) { idx = i; break; }
    if (idx < 0) for (let i = secuencia.length - 1; i >= 0; i--) if (secuencia[i]!.municipio && secuencia[i]!.municipio === s.municipio) { idx = i; break; }
    if (idx < 0) secuencia.push(s);
    else secuencia.splice(idx + 1, 0, s);
  }

  const tramos: TramoDia[] = [];
  let reloj = 0;
  let km = 0;
  let minutosDesp = 0;
  let minutosVis = 0;
  let orientativo = false;
  let previa: ParadaDia | null = null;
  for (const p of secuencia) {
    let kmTramo: number | null = null;
    let min = 0;
    if (previa === null) {
      if (base && p.punto) {
        kmTramo = haversineKm(base.lat, base.lng, p.punto.lat, p.punto.lng);
        min = minutosConduccion(kmTramo, params);
      } else if (base) {
        min = DESPLAZAMIENTO_SIN_COORDENADAS_MIN.otro;
        orientativo = true;
      }
    } else if (previa.punto && p.punto) {
      kmTramo = haversineKm(previa.punto.lat, previa.punto.lng, p.punto.lat, p.punto.lng);
      min = minutosConduccion(kmTramo, params);
    } else {
      min = minutosSinCoordenadas(previa, p);
      orientativo = true;
    }
    if (p.aproximada) orientativo = true;
    reloj += min;
    tramos.push({ clave: p.clave, kmDesdeAnterior: kmTramo, minutosDesplazamiento: min, llegadaMin: reloj });
    const visita = minutosParada(p.maquinas, params);
    reloj += visita;
    minutosVis += visita;
    minutosDesp += min;
    if (kmTramo != null) km += kmTramo;
    previa = p;
  }
  if (base && previa) {
    if (previa.punto) {
      const vuelta = haversineKm(previa.punto.lat, previa.punto.lng, base.lat, base.lng);
      km += vuelta;
      minutosDesp += minutosConduccion(vuelta, params);
    } else {
      minutosDesp += DESPLAZAMIENTO_SIN_COORDENADAS_MIN.otro;
      orientativo = true;
    }
  }
  return { tramos, minutosVisitas: minutosVis, minutosDesplazamiento: minutosDesp, km, orientativo };
}

// ---------------------------------------------------------------------------
// Planificación
// ---------------------------------------------------------------------------

export interface TecnicoPlan {
  id: string;
  base: Punto | null;
  /** Minutos de jornada por día de la semana (0 = lunes); null = no trabaja. */
  jornadaPorDia: (number | null)[];
}

export interface EntradaPlan {
  paradas: ParadaPlan[];
  tecnicos: TecnicoPlan[];
  /** Minutos ya ocupados por técnico y día: clave `${tecnico}|${dia}`. */
  ocupadoMin: Record<string, number>;
  /** Días festivos no laborables. */
  festivos: string[];
  /** Primer día que se puede proponer (mañana). */
  primerDia: string;
  params: ParametrosRuta;
  /** Paradas fijadas o movidas a mano en la propuesta anterior: se respetan tal cual. */
  fijadas?: { clave: string; tecnico: string; fecha: string }[];
  /** Paradas quitadas a mano: no se colocan. */
  excluidas?: string[];
}

export interface Colocacion {
  clave: string;
  tecnico: string;
  fecha: string;
  orden: number;
  franja: "manana" | "tarde";
  kmDesdeAnterior: number | null;
  minutosDesplazamiento: number;
  fijada: boolean;
}

export interface DiaPlan {
  tecnico: string;
  fecha: string;
  claves: string[];
  minutosJornada: number;
  minutosOcupados: number;
  minutosUsados: number;
  km: number;
  orientativo: boolean;
}

export interface NoCabe {
  clave: string;
  motivo: string;
}

export interface ResultadoPlan {
  colocadas: Colocacion[];
  dias: DiaPlan[];
  noCaben: NoCabe[];
  excluidas: string[];
}

function rangoTexto(desde: string, hasta: string): string {
  return `entre el ${fechaCortaClave(desde)} y el ${fechaCortaClave(hasta)}`;
}

/** Distancia «de ordenar» entre dos paradas: km si hay puntos; si no, escalones por CP/municipio/zona. */
export function cercania(a: ParadaPlan, b: ParadaPlan): number {
  if (a.punto && b.punto) return haversineKm(a.punto.lat, a.punto.lng, b.punto.lat, b.punto.lng);
  if (a.cp && a.cp === b.cp) return 2;
  if (a.municipio && a.municipio === b.municipio) return 5;
  if (a.pool !== "fuera" && a.pool === b.pool) return 15;
  return 50;
}

/**
 * Propuesta voraz y repetible (§4.3):
 *   1. Lo fijado a mano va tal cual; lo de fecha fija va a su día con el
 *      técnico preferido o el menos cargado que trabaje ese día.
 *   2. El resto, por vencimiento: la primera sin colocar es la semilla. Se
 *      prueban los técnicos (preferido primero; después de menos a más carga)
 *      y, para cada uno, los días de su ventana del más cercano al vencimiento
 *      al más lejano (a igual distancia, antes adelantar que retrasar). Gana
 *      el primer día en el que la parada cabe en la jornada contando
 *      desplazamientos.
 *   3. Ese día se rellena con las paradas sin colocar de su misma zona (o de
 *      fuera de zona) más cercanas a la semilla cuya ventana y días de zona
 *      incluyan ese día, mientras quepan.
 *   4. Lo que no cabe en ningún día de su ventana va a «No cabe» con motivo.
 */
export function planificarRutas(e: EntradaPlan): ResultadoPlan {
  const { params } = e;
  const festivos = new Set(e.festivos);
  const excluidas = new Set(e.excluidas ?? []);
  const tecnicos = [...e.tecnicos].sort((a, b) => a.id.localeCompare(b.id));
  const tecPorId = new Map(tecnicos.map((t) => [t.id, t]));
  const paradas = [...e.paradas].sort((a, b) => a.vencimiento.localeCompare(b.vencimiento) || a.clave.localeCompare(b.clave));
  const porClave = new Map(paradas.map((p) => [p.clave, p]));

  const dias = new Map<string, { tecnico: string; fecha: string; claves: string[] }>();
  const colocada = new Set<string>();
  const fijadasManual = new Set<string>();
  const noCaben: NoCabe[] = [];

  const carga = new Map<string, number>();
  for (const t of tecnicos) carga.set(t.id, 0);
  for (const [k, min] of Object.entries(e.ocupadoMin)) {
    const tec = k.split("|")[0]!;
    if (carga.has(tec)) carga.set(tec, (carga.get(tec) ?? 0) + min);
  }

  const jornada = (t: TecnicoPlan, fecha: string): number => t.jornadaPorDia[diaSemana(fecha)] ?? 0;
  const ocupado = (tec: string, fecha: string) => e.ocupadoMin[`${tec}|${fecha}`] ?? 0;
  const clavesDia = (tec: string, fecha: string) => dias.get(`${tec}|${fecha}`)?.claves ?? [];

  const cabe = (t: TecnicoPlan, fecha: string, claves: string[]): boolean => {
    const j = jornada(t, fecha);
    if (j <= 0) return false;
    const o = ordenarDia(t.base, claves.map((c) => porClave.get(c)!), params);
    return ocupado(t.id, fecha) + o.minutosVisitas + o.minutosDesplazamiento <= j;
  };

  const poner = (p: ParadaPlan, tec: string, fecha: string) => {
    const k = `${tec}|${fecha}`;
    const d = dias.get(k) ?? { tecnico: tec, fecha, claves: [] };
    d.claves.push(p.clave);
    dias.set(k, d);
    colocada.add(p.clave);
    carga.set(tec, (carga.get(tec) ?? 0) + minutosParada(p.maquinas, params));
  };

  const ordenTecnicos = (preferido: string | null): TecnicoPlan[] => {
    const resto = tecnicos
      .filter((t) => t.id !== preferido)
      .sort((a, b) => (carga.get(a.id) ?? 0) - (carga.get(b.id) ?? 0) || a.id.localeCompare(b.id));
    const pref = preferido ? tecPorId.get(preferido) : undefined;
    return pref ? [pref, ...resto] : resto;
  };

  const diaPermitido = (p: ParadaPlan, t: TecnicoPlan, fecha: string): boolean =>
    !festivos.has(fecha) && jornada(t, fecha) > 0 && (p.weekdays === null || p.weekdays.includes(diaSemana(fecha)));

  const diasCandidatos = (p: ParadaPlan, t: TecnicoPlan): string[] => {
    const { desde, hasta } = ventanaParada(p.vencimiento, e.primerDia, params);
    const out: string[] = [];
    for (let f = desde; f <= hasta; f = sumarDias(f, 1)) if (diaPermitido(p, t, f)) out.push(f);
    return out.sort((a, b) => {
      const da = Math.abs(diasEntre(p.vencimiento, a));
      const db = Math.abs(diasEntre(p.vencimiento, b));
      return da - db || a.localeCompare(b);
    });
  };

  // 1a) Fijadas a mano.
  for (const f of [...(e.fijadas ?? [])].sort((a, b) => a.clave.localeCompare(b.clave))) {
    const p = porClave.get(f.clave);
    if (!p || excluidas.has(p.clave) || colocada.has(p.clave) || !tecPorId.has(f.tecnico)) continue;
    poner(p, f.tecnico, f.fecha);
    fijadasManual.add(p.clave);
  }

  // 1b) Fecha fija (confirmada o elegida por el cliente): su día, técnico por preferencia y carga.
  for (const p of paradas) {
    if (colocada.has(p.clave) || excluidas.has(p.clave) || !p.fechaFija) continue;
    const fecha = p.fechaFija;
    const orden = ordenTecnicos(p.tecnicoPreferido);
    const elegido =
      orden.find((t) => jornada(t, fecha) > 0 && cabe(t, fecha, [...clavesDia(t.id, fecha), p.clave])) ??
      orden.find((t) => jornada(t, fecha) > 0) ??
      orden[0];
    if (!elegido) {
      noCaben.push({ clave: p.clave, motivo: "No hay técnicos en la propuesta" });
      continue;
    }
    poner(p, elegido.id, fecha);
  }

  // 2-4) Semillas por vencimiento.
  for (const semilla of paradas) {
    if (colocada.has(semilla.clave) || excluidas.has(semilla.clave)) continue;
    if (!semilla.localizable) {
      noCaben.push({ clave: semilla.clave, motivo: "Sin localizar: falta la dirección o su código postal" });
      continue;
    }
    if (tecnicos.length === 0) {
      noCaben.push({ clave: semilla.clave, motivo: "No hay técnicos en la propuesta" });
      continue;
    }
    let hecho: { t: TecnicoPlan; fecha: string } | null = null;
    let algunDia = false;
    for (const t of ordenTecnicos(semilla.tecnicoPreferido)) {
      for (const fecha of diasCandidatos(semilla, t)) {
        algunDia = true;
        if (cabe(t, fecha, [...clavesDia(t.id, fecha), semilla.clave])) {
          hecho = { t, fecha };
          break;
        }
      }
      if (hecho) break;
    }
    const ventana = ventanaParada(semilla.vencimiento, e.primerDia, params);
    if (!hecho) {
      noCaben.push({
        clave: semilla.clave,
        motivo: algunDia
          ? `${semilla.grupoNombre}: sin hueco en la jornada ${rangoTexto(ventana.desde, ventana.hasta)}`
          : `${semilla.grupoNombre}: ningún técnico trabaja los días de la zona ${rangoTexto(ventana.desde, ventana.hasta)}`,
      });
      continue;
    }
    const { t, fecha } = hecho;
    poner(semilla, t.id, fecha);

    // Relleno con las más cercanas a la semilla.
    const vecinas = paradas
      .filter(
        (p) =>
          !colocada.has(p.clave) &&
          !excluidas.has(p.clave) &&
          p.localizable &&
          !p.fechaFija &&
          p.pool === semilla.pool &&
          (p.tecnicoPreferido === null || p.tecnicoPreferido === t.id || !tecPorId.has(p.tecnicoPreferido)) &&
          diaPermitido(p, t, fecha),
      )
      .filter((p) => {
        const v = ventanaParada(p.vencimiento, e.primerDia, params);
        return fecha >= v.desde && fecha <= v.hasta;
      })
      .map((p) => ({ p, d: cercania(semilla, p) }))
      .sort((a, b) => a.d - b.d || a.p.vencimiento.localeCompare(b.p.vencimiento) || a.p.clave.localeCompare(b.p.clave));
    for (const { p } of vecinas) {
      if (cabe(t, fecha, [...clavesDia(t.id, fecha), p.clave])) poner(p, t.id, fecha);
    }
  }

  // Orden, franja y kilómetros de cada día.
  const colocadas: Colocacion[] = [];
  const listaDias: DiaPlan[] = [];
  const clavesDias = [...dias.keys()].sort();
  for (const k of clavesDias) {
    const d = dias.get(k)!;
    const t = tecPorId.get(d.tecnico)!;
    const j = jornada(t, d.fecha) || params.jornadaMin;
    const o = ordenarDia(t.base, d.claves.map((c) => porClave.get(c)!), params);
    o.tramos.forEach((tr, i) => {
      colocadas.push({
        clave: tr.clave,
        tecnico: d.tecnico,
        fecha: d.fecha,
        orden: i + 1,
        franja: tr.llegadaMin < j / 2 ? "manana" : "tarde",
        kmDesdeAnterior: tr.kmDesdeAnterior == null ? null : Math.round(tr.kmDesdeAnterior * 10) / 10,
        minutosDesplazamiento: tr.minutosDesplazamiento,
        fijada: fijadasManual.has(tr.clave),
      });
    });
    listaDias.push({
      tecnico: d.tecnico,
      fecha: d.fecha,
      claves: o.tramos.map((x) => x.clave),
      minutosJornada: j,
      minutosOcupados: ocupado(d.tecnico, d.fecha),
      minutosUsados: ocupado(d.tecnico, d.fecha) + o.minutosVisitas + o.minutosDesplazamiento,
      km: Math.round(o.km * 10) / 10,
      orientativo: o.orientativo,
    });
  }
  return {
    colocadas,
    dias: listaDias,
    noCaben,
    excluidas: paradas.filter((p) => excluidas.has(p.clave)).map((p) => p.clave),
  };
}

// ---------------------------------------------------------------------------
// Textos de la vista
// ---------------------------------------------------------------------------

/** «vence el 14-09 · adelantada 6 días · a 2,1 km de la anterior» (diseño §5.2). */
export function textoPorQue(c: {
  vencimiento: string;
  fecha: string;
  orden: number | null;
  kmDesdeAnterior: number | null;
  minutosDesplazamiento: number | null;
  aproximada: boolean;
  fechaFija: boolean;
}): string {
  const partes = [`vence el ${fechaCortaClave(c.vencimiento)}`];
  const dif = diasEntre(c.vencimiento, c.fecha);
  if (c.fechaFija) partes.push("fecha del cliente");
  else if (dif < 0) partes.push(`adelantada ${-dif} ${-dif === 1 ? "día" : "días"}`);
  else if (dif > 0) partes.push(`retrasada ${dif} ${dif === 1 ? "día" : "días"}`);
  if (c.kmDesdeAnterior != null) {
    const km = c.kmDesdeAnterior.toLocaleString("es-ES", { maximumFractionDigits: 1 });
    partes.push(`a ${km} km${c.aproximada ? " aprox." : ""} de ${c.orden === 1 ? "la base" : "la anterior"}`);
  } else if (c.minutosDesplazamiento) {
    partes.push(`~${c.minutosDesplazamiento} min de desplazamiento (sin coordenadas)`);
  }
  return partes.join(" · ");
}

// ---------------------------------------------------------------------------
// Revisar, aplicar y deshacer
// ---------------------------------------------------------------------------

export interface FilaPropuesta {
  maintenance_job_id: string;
  fecha: string | null;
  franja: "manana" | "tarde" | null;
  technician_user_id: string | null;
  excluida: boolean;
  fecha_fija: boolean;
  scheduled_at_previo: string | null;
  technician_previo: string | null;
  status_previo: string | null;
  /** Día de Madrid de `scheduled_at_previo` (lo calcula quien llama). */
  dia_previo: string | null;
}

export interface ResumenAplicacion {
  cambianFecha: number;
  recibenTecnico: number;
  quedanIgual: number;
  noCaben: number;
  quitadas: number;
  movidasMucho: { id: string; dias: number }[];
}

/** Resumen antes de confirmar (§5.3). Cuenta visitas, no paradas. */
export function resumenAplicacion(filas: FilaPropuesta[]): ResumenAplicacion {
  const r: ResumenAplicacion = { cambianFecha: 0, recibenTecnico: 0, quedanIgual: 0, noCaben: 0, quitadas: 0, movidasMucho: [] };
  for (const f of filas) {
    if (f.excluida) { r.quitadas += 1; continue; }
    if (!f.fecha) { r.noCaben += 1; continue; }
    const cambiaFecha = !f.fecha_fija && f.dia_previo !== f.fecha;
    const cambiaTec = (f.technician_previo ?? null) !== (f.technician_user_id ?? null);
    if (cambiaFecha) r.cambianFecha += 1;
    if (cambiaTec) r.recibenTecnico += 1;
    if (!cambiaFecha && !cambiaTec) r.quedanIgual += 1;
    if (cambiaFecha && f.dia_previo) {
      const d = diasEntre(f.dia_previo, f.fecha);
      if (Math.abs(d) > DIAS_AVISO_MOVIDA) r.movidasMucho.push({ id: f.maintenance_job_id, dias: d });
    }
  }
  r.movidasMucho.sort((a, b) => Math.abs(b.dias) - Math.abs(a.dias) || a.id.localeCompare(b.id));
  return r;
}

export function mismoInstante(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  return !isNaN(ta) && ta === tb;
}

export type MotivoSaltada = "no_encontrada" | "cambiada" | "estado";

export const TEXTO_MOTIVO_SALTADA: Record<MotivoSaltada, string> = {
  no_encontrada: "ya no existe",
  cambiada: "alguien la cambió después de calcular",
  estado: "ya no está pendiente",
};

/**
 * Qué filas se pueden aplicar: solo las colocadas, y solo si la visita sigue
 * exactamente como estaba al calcular (mismo estado, fecha y técnico). Las
 * filas que no cambian nada no se escriben. `actuales` se leen en servidor
 * CON el filtro de empresa.
 */
export function clasificarParaAplicar<F extends FilaPropuesta>(
  filas: F[],
  actuales: { id: string; status: string; scheduled_at: string | null; technician_user_id: string | null }[],
): { aplicables: F[]; sinCambios: F[]; saltadas: { id: string; motivo: MotivoSaltada }[] } {
  const porId = new Map(actuales.map((a) => [a.id, a]));
  const aplicables: F[] = [];
  const sinCambios: F[] = [];
  const saltadas: { id: string; motivo: MotivoSaltada }[] = [];
  for (const f of [...filas].sort((a, b) => a.maintenance_job_id.localeCompare(b.maintenance_job_id))) {
    if (f.excluida || !f.fecha) continue;
    const a = porId.get(f.maintenance_job_id);
    if (!a) { saltadas.push({ id: f.maintenance_job_id, motivo: "no_encontrada" }); continue; }
    if (a.status !== "preprogrammed" && a.status !== "scheduled") { saltadas.push({ id: a.id, motivo: "estado" }); continue; }
    if (
      a.status !== f.status_previo ||
      !mismoInstante(a.scheduled_at, f.scheduled_at_previo) ||
      (a.technician_user_id ?? null) !== (f.technician_previo ?? null)
    ) {
      saltadas.push({ id: a.id, motivo: "cambiada" });
      continue;
    }
    const cambiaFecha = !f.fecha_fija && f.dia_previo !== f.fecha;
    const cambiaTec = (f.technician_previo ?? null) !== (f.technician_user_id ?? null);
    if (cambiaFecha || cambiaTec) aplicables.push(f);
    else sinCambios.push(f);
  }
  return { aplicables, sinCambios, saltadas };
}

/**
 * Qué filas aplicadas se pueden devolver a como estaban: dentro de
 * DIAS_DESHACER desde que se aplicó y solo si nadie ha tocado la visita
 * después (mismo estado que antes, y la fecha y el técnico que escribió
 * «Aplicar»). Si el cliente ya confirmó, la visita pasó a `scheduled` y no se
 * deshace.
 */
export function clasificarParaDeshacer<
  F extends {
    maintenance_job_id: string;
    resultado: string | null;
    status_previo: string | null;
    scheduled_at_aplicado: string | null;
    technician_aplicado: string | null;
  },
>(
  filas: F[],
  actuales: { id: string; status: string; scheduled_at: string | null; technician_user_id: string | null }[],
): { deshacibles: F[]; tocadas: string[] } {
  const porId = new Map(actuales.map((a) => [a.id, a]));
  const deshacibles: F[] = [];
  const tocadas: string[] = [];
  for (const f of filas) {
    if (f.resultado !== "aplicada") continue;
    const a = porId.get(f.maintenance_job_id);
    if (
      a &&
      a.status === f.status_previo &&
      mismoInstante(a.scheduled_at, f.scheduled_at_aplicado) &&
      (a.technician_user_id ?? null) === (f.technician_aplicado ?? null)
    ) {
      deshacibles.push(f);
    } else {
      tocadas.push(f.maintenance_job_id);
    }
  }
  return { deshacibles, tocadas };
}

/** ¿Se puede aún deshacer una propuesta aplicada en `aplicadaAt`? */
export function puedeDeshacerse(aplicadaAt: string | null, ahoraMs: number): boolean {
  if (!aplicadaAt) return false;
  const t = Date.parse(aplicadaAt);
  return !isNaN(t) && ahoraMs - t <= DIAS_DESHACER * 86400000;
}

/** Aviso único por técnico al aplicar. Fechas ya formateadas. */
export function textoAvisoRuta(n: number, primera: string, ultima: string): { title: string; body: string } {
  const rango = primera === ultima ? `para el ${primera}` : `entre el ${primera} y el ${ultima}`;
  if (n === 1) {
    return {
      title: "Mantenimiento en tu ruta",
      body: `Tienes un mantenimiento nuevo en tu ruta ${rango}, pendiente de que lo confirme el cliente.`,
    };
  }
  return {
    title: `${n} mantenimientos en tu ruta`,
    body: `Tienes ${n} mantenimientos nuevos en tu ruta ${rango}, pendientes de que los confirme el cliente.`,
  };
}

// ---------------------------------------------------------------------------
// Vista de la propuesta (paradas y días)
// ---------------------------------------------------------------------------

export interface FilaParaVista {
  maintenance_job_id: string;
  parada_clave: string;
  customer_id: string | null;
  grupo_nombre: string | null;
  cp: string | null;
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
  aproximada: boolean;
  motivo: string | null;
  technician_previo: string | null;
  resultado: string | null;
  /** Día de Madrid de la fecha previa (lo calcula quien llama). */
  dia_previo: string | null;
}

export interface ParadaVista {
  clave: string;
  visitaIds: string[];
  cliente: string;
  grupo: string;
  cp: string;
  vencimiento: string;
  fecha: string | null;
  franja: "manana" | "tarde" | null;
  orden: number | null;
  tecnico: string | null;
  tecnicoPrevio: string | null;
  diaPrevio: string | null;
  maquinas: number;
  fijada: boolean;
  excluida: boolean;
  fechaFija: boolean;
  aproximada: boolean;
  motivo: string | null;
  porQue: string | null;
  cambiaFecha: boolean;
  kmDesdeAnterior: number | null;
  minutos: number;
}

export interface DiaVista {
  clave: string;
  tecnico: string;
  fecha: string;
  paradas: ParadaVista[];
  /** Km en línea recta entre paradas (sin la vuelta). */
  km: number;
  /** Visitas + desplazamientos (sin la vuelta ni lo que ya tenía el técnico). */
  minutos: number;
  orientativo: boolean;
}

/** Agrupa las filas (una por visita) en paradas y días para pintar la propuesta. */
export function construirVista(
  filas: FilaParaVista[],
  clientes: Record<string, string>,
  params: Pick<ParametrosRuta, "minutosVisita">,
): { dias: DiaVista[]; noCaben: ParadaVista[]; quitadas: ParadaVista[] } {
  const porClave = new Map<string, FilaParaVista[]>();
  for (const f of filas) porClave.set(f.parada_clave, [...(porClave.get(f.parada_clave) ?? []), f]);
  const paradas: ParadaVista[] = [];
  for (const [clave, fs] of porClave) {
    const ordenadas = [...fs].sort((a, b) => a.maintenance_job_id.localeCompare(b.maintenance_job_id));
    const f = ordenadas[0]!;
    const cambiaFecha = !!f.fecha && !f.fecha_fija && ordenadas.some((x) => x.dia_previo !== f.fecha);
    paradas.push({
      clave,
      visitaIds: ordenadas.map((x) => x.maintenance_job_id),
      cliente: (f.customer_id && clientes[f.customer_id]) || "—",
      grupo: f.grupo_nombre ?? "—",
      cp: f.cp ?? "",
      vencimiento: f.vencimiento,
      fecha: f.fecha,
      franja: f.franja,
      orden: f.orden,
      tecnico: f.technician_user_id,
      tecnicoPrevio: f.technician_previo,
      diaPrevio: f.dia_previo,
      maquinas: ordenadas.length,
      fijada: f.fijada,
      excluida: f.excluida,
      fechaFija: f.fecha_fija,
      aproximada: f.aproximada,
      motivo: f.motivo,
      porQue: f.fecha
        ? textoPorQue({
            vencimiento: f.vencimiento,
            fecha: f.fecha,
            orden: f.orden,
            kmDesdeAnterior: f.km_desde_anterior,
            minutosDesplazamiento: f.minutos_desplazamiento,
            aproximada: f.aproximada,
            fechaFija: f.fecha_fija,
          })
        : null,
      cambiaFecha,
      kmDesdeAnterior: f.km_desde_anterior,
      minutos: minutosParada(ordenadas.length, params) + (f.minutos_desplazamiento ?? 0),
    });
  }
  const dias = new Map<string, DiaVista>();
  const noCaben: ParadaVista[] = [];
  const quitadas: ParadaVista[] = [];
  for (const p of paradas) {
    if (p.excluida) { quitadas.push(p); continue; }
    if (!p.fecha || !p.tecnico) { noCaben.push(p); continue; }
    const k = `${p.tecnico}|${p.fecha}`;
    const d = dias.get(k) ?? { clave: k, tecnico: p.tecnico, fecha: p.fecha, paradas: [], km: 0, minutos: 0, orientativo: false };
    d.paradas.push(p);
    d.km += p.kmDesdeAnterior ?? 0;
    d.minutos += p.minutos;
    if (p.aproximada || p.kmDesdeAnterior == null) d.orientativo = true;
    dias.set(k, d);
  }
  const lista = [...dias.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.tecnico.localeCompare(b.tecnico));
  for (const d of lista) {
    d.paradas.sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || a.clave.localeCompare(b.clave));
    d.km = Math.round(d.km * 10) / 10;
  }
  const porVenc = (a: ParadaVista, b: ParadaVista) => a.vencimiento.localeCompare(b.vencimiento) || a.clave.localeCompare(b.clave);
  return { dias: lista, noCaben: noCaben.sort(porVenc), quitadas: quitadas.sort(porVenc) };
}
