/**
 * Planificador de rutas de mantenimiento · FASE 1 (docs/DISENO_RUTAS_MANTENIMIENTO.md).
 *
 * Lógica pura, sin BD ni servicios externos, para poder probarla:
 *   1. Zona de un código postal (`service_zones`): gana el prefijo MÁS LARGO.
 *   2. Visitas → paradas: mismo cliente + misma dirección con vencimiento en
 *      una ventana de 30 días ocupan una sola parada.
 *   3. Paradas → grupos: zona si el CP casa con una zona activa; si no, por
 *      municipio (con sus CP); sin CP o sin dirección → «Sin localizar».
 *   4. Cifras por grupo y barras por semana.
 *
 * Sin zonas definidas (caso real de todas las empresas a 2026-12-04) todo cae
 * en municipios y «Sin localizar»; en cuanto alguien crea zonas en
 * /configuracion/zonas se usan solas, sin tocar nada aquí.
 */

/** Ventana (días) en la que varias visitas del mismo sitio son una parada. */
export const VENTANA_PARADA_DIAS = 30;

/** Tope de visitas por asignación en lote (también lo valida la acción). */
export const MAX_SELECCION_LOTE = 200;

/** Estados de visita que el planificador puede asignar. */
export const ESTADOS_ASIGNABLES = ["preprogrammed", "scheduled"] as const;

export interface ZonaServicio {
  id: string;
  name: string;
  postal_prefixes: string[] | null;
  weekdays: number[] | null;
  active: boolean | null;
  /** Técnico habitual (fase 2, opcional; puede no existir la columna aún). */
  technician_user_id?: string | null;
}

/** Visita ya resuelta con su dirección (la resolución la hace datos.ts). */
export interface VisitaRuta {
  id: string;
  customer_id: string;
  cliente: string;
  address_id: string | null;
  postal_code: string | null;
  city: string | null;
  tiene_coordenadas: boolean;
  /** Coordenadas puestas por la cola nocturna como centro de calle o de pueblo. */
  coordenadas_aproximadas?: boolean;
  /** Última petición de confirmación al cliente (`customer_reminder_sent_at`). */
  correo_pedido_at?: string | null;
  /** ISO con zona. */
  scheduled_at: string;
  /** Clave de día de Madrid ("YYYY-MM-DD") de `scheduled_at`. */
  dia: string;
  status: string;
  kind: string | null;
  technician_user_id: string | null;
  customer_equipment_id: string | null;
  /** Coordenadas de la dirección (fase 2: orden y desplazamientos). */
  lat?: number | null;
  lng?: number | null;
  /** Fecha que no se mueve: confirmada o elegida/hablada con el cliente (fase 2). */
  fecha_fija?: boolean;
}

export interface Parada {
  clave: string;
  customer_id: string;
  cliente: string;
  address_id: string | null;
  postal_code: string | null;
  city: string | null;
  tiene_coordenadas: boolean;
  /** Alguna de sus visitas tiene la ubicación aproximada. */
  coordenadas_aproximadas: boolean;
  /** Día de vencimiento de la parada = el más temprano de sus visitas. */
  dia: string;
  atrasada: boolean;
  visitas: VisitaRuta[];
}

export type TipoGrupo = "zona" | "municipio" | "sin_localizar";

export interface CifrasGrupo {
  paradas: number;
  visitas: number;
  /** Paradas con alguna visita sin técnico. */
  sinTecnico: number;
  atrasadas: number;
  sinCoordenadas: number;
}

export interface GrupoRuta {
  clave: string;
  tipo: TipoGrupo;
  nombre: string;
  /** Días de la semana de la zona (0 = lunes). Vacío fuera de zona. */
  weekdays: number[];
  codigosPostales: { cp: string; paradas: number }[];
  paradas: Parada[];
  cifras: CifrasGrupo;
  /** Paradas por semana del periodo (lunes "YYYY-MM-DD"); atrasadas aparte. */
  semanas: { semana: string; paradas: number }[];
}

export interface ResumenRutas {
  grupos: GrupoRuta[];
  totales: CifrasGrupo;
  semanas: string[];
}

// ---------------------------------------------------------------------------
// Normalización
// ---------------------------------------------------------------------------

/** CP sin espacios ni guiones. "" si no hay. */
export function normalizarCp(cp: string | null | undefined): string {
  return (cp ?? "").replace(/[\s-]/g, "").trim();
}

/** Clave de municipio tolerante a mayúsculas, tildes y «(Mallorca)». */
export function claveMunicipio(city: string | null | undefined): string {
  return (city ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9ñ' ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Zona de un CP
// ---------------------------------------------------------------------------

/**
 * Zona activa cuyo prefijo más largo casa con el CP (`startsWith`, como
 * `availability.ts`). Empate de longitud → la de nombre menor, para que el
 * resultado no dependa del orden de lectura. null si no casa ninguna.
 */
export function zonaDeCp(
  cp: string | null | undefined,
  zonas: ZonaServicio[],
): ZonaServicio | null {
  const c = normalizarCp(cp);
  if (!c) return null;
  let mejor: ZonaServicio | null = null;
  let largo = 0;
  for (const z of zonas) {
    if (z.active === false) continue;
    for (const p of z.postal_prefixes ?? []) {
      const pref = normalizarCp(p);
      if (!pref || !c.startsWith(pref)) continue;
      if (
        pref.length > largo ||
        (pref.length === largo && mejor && z.name.localeCompare(mejor.name, "es") < 0)
      ) {
        mejor = z;
        largo = pref.length;
      }
    }
  }
  return mejor;
}

// ---------------------------------------------------------------------------
// Fechas (claves "YYYY-MM-DD", sin zona)
// ---------------------------------------------------------------------------

function partes(clave: string): [number, number, number] {
  const [y = NaN, m = NaN, d = NaN] = clave.split("-").map(Number);
  return [y, m, d];
}

function utcDeClave(clave: string): number {
  const [y, m, d] = partes(clave);
  return Date.UTC(y, m - 1, d);
}

function claveDeUtc(t: number): string {
  const f = new Date(t);
  return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, "0")}-${String(
    f.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Lunes de la semana de la clave. */
export function lunesDeSemana(clave: string): string {
  const t = utcDeClave(clave);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // 0 = lunes
  return claveDeUtc(t - dow * 86400000);
}

/** Lunes de cada semana que toca el periodo [desde, hasta). */
export function semanasDelPeriodo(desde: string, hastaExclusiva: string): string[] {
  const out: string[] = [];
  const fin = utcDeClave(hastaExclusiva);
  let t = utcDeClave(lunesDeSemana(desde));
  while (t < fin) {
    out.push(claveDeUtc(t));
    t += 7 * 86400000;
  }
  return out;
}

function diasEntre(a: string, b: string): number {
  return Math.round((utcDeClave(b) - utcDeClave(a)) / 86400000);
}

export type ClavePeriodo = "dos_semanas" | "este_mes" | "mes_siguiente" | "tres_meses" | "personalizado";

/** Periodo con el que se abre el planificador (Mario 2026-12-04). */
export const PERIODO_POR_DEFECTO: ClavePeriodo = "dos_semanas";

export const PERIODOS: Record<ClavePeriodo, string> = {
  dos_semanas: "Próximas 2 semanas",
  este_mes: "Este mes",
  mes_siguiente: "Mes siguiente",
  tres_meses: "3 meses",
  personalizado: "Personalizado",
};

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;

function primeroDeMes(clave: string, mesesMas: number): string {
  const [y, m] = partes(clave);
  const total = y * 12 + (m - 1) + mesesMas;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

/**
 * Periodo [desde, hastaExclusiva) en claves de día de Madrid. «Próximas 2
 * semanas» = de hoy a hoy+13 (14 días, el periodo por defecto). «3 meses» =
 * este mes y los dos siguientes. Personalizado: fechas inclusivas, máximo un
 * año; si vienen mal, cae en el periodo por defecto.
 */
export function resolverPeriodo(
  clave: string | undefined,
  hoy: string,
  desdeTxt?: string,
  hastaTxt?: string,
): { clave: ClavePeriodo; desde: string; hastaExclusiva: string } {
  if (clave === "este_mes") {
    return { clave, desde: primeroDeMes(hoy, 0), hastaExclusiva: primeroDeMes(hoy, 1) };
  }
  if (clave === "mes_siguiente") {
    return { clave, desde: primeroDeMes(hoy, 1), hastaExclusiva: primeroDeMes(hoy, 2) };
  }
  if (clave === "personalizado" && desdeTxt && hastaTxt && RE_DIA.test(desdeTxt) && RE_DIA.test(hastaTxt)) {
    const fin = claveDeUtc(utcDeClave(hastaTxt) + 86400000);
    const dias = diasEntre(desdeTxt, fin);
    if (!isNaN(dias) && dias > 0 && dias <= 366) {
      return { clave, desde: desdeTxt, hastaExclusiva: fin };
    }
  }
  if (clave === "tres_meses") {
    return { clave, desde: primeroDeMes(hoy, 0), hastaExclusiva: primeroDeMes(hoy, 3) };
  }
  return { clave: "dos_semanas", desde: hoy, hastaExclusiva: claveDeUtc(utcDeClave(hoy) + 14 * 86400000) };
}

/**
 * ¿Entra la visita en el planificador? `preprogrammed` siempre; `scheduled`
 * solo sin técnico (con técnico ya está planificada y no se toca). Dentro del
 * periodo, o atrasada (antes de hoy) aunque el periodo empiece más tarde.
 */
export function esCandidata(
  v: { status: string; technician_user_id: string | null; dia: string },
  periodo: { desde: string; hastaExclusiva: string },
  hoy: string,
): boolean {
  if (v.status === "scheduled" && v.technician_user_id) return false;
  if (v.status !== "preprogrammed" && v.status !== "scheduled") return false;
  if (v.dia >= periodo.hastaExclusiva) return false;
  return v.dia >= periodo.desde || v.dia < hoy;
}

// ---------------------------------------------------------------------------
// Paradas
// ---------------------------------------------------------------------------

/**
 * Junta visitas del mismo cliente y la misma dirección cuyo vencimiento cae
 * dentro de `ventanaDias` desde la primera de la parada. Sin dirección, la
 * clave es el cliente (todas sus visitas sin dirección van juntas).
 * Determinista: ordena por día y luego por id.
 */
export function agruparEnParadas(
  visitas: VisitaRuta[],
  hoy: string,
  ventanaDias: number = VENTANA_PARADA_DIAS,
): Parada[] {
  const ordenadas = [...visitas].sort(
    (a, b) => a.dia.localeCompare(b.dia) || a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id),
  );
  const abiertas = new Map<string, Parada>();
  const out: Parada[] = [];
  for (const v of ordenadas) {
    const sitio = `${v.customer_id}|${v.address_id ?? "sin-direccion"}`;
    const actual = abiertas.get(sitio);
    if (actual && diasEntre(actual.dia, v.dia) <= ventanaDias) {
      actual.visitas.push(v);
      actual.tiene_coordenadas = actual.tiene_coordenadas && v.tiene_coordenadas;
      actual.coordenadas_aproximadas = actual.coordenadas_aproximadas || !!v.coordenadas_aproximadas;
      continue;
    }
    const p: Parada = {
      clave: `${sitio}|${v.dia}`,
      customer_id: v.customer_id,
      cliente: v.cliente,
      address_id: v.address_id,
      postal_code: v.postal_code,
      city: v.city,
      tiene_coordenadas: v.tiene_coordenadas,
      coordenadas_aproximadas: !!v.coordenadas_aproximadas,
      dia: v.dia,
      atrasada: v.dia < hoy,
      visitas: [v],
    };
    abiertas.set(sitio, p);
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Grupos
// ---------------------------------------------------------------------------

export const CLAVE_SIN_LOCALIZAR = "sin-localizar";

/** Grupo al que pertenece una parada (reglas §3 del diseño). */
export function grupoDeParada(
  p: Pick<Parada, "address_id" | "postal_code" | "city">,
  zonas: ZonaServicio[],
): { clave: string; tipo: TipoGrupo; nombre: string; zona: ZonaServicio | null } {
  const cp = normalizarCp(p.postal_code);
  if (!p.address_id || !cp) {
    return { clave: CLAVE_SIN_LOCALIZAR, tipo: "sin_localizar", nombre: "Sin localizar", zona: null };
  }
  const zona = zonaDeCp(cp, zonas);
  if (zona) return { clave: `zona:${zona.id}`, tipo: "zona", nombre: zona.name, zona };
  const muni = claveMunicipio(p.city);
  if (!muni) {
    return { clave: `cp:${cp}`, tipo: "municipio", nombre: `CP ${cp} (sin municipio)`, zona: null };
  }
  return { clave: `municipio:${muni}`, tipo: "municipio", nombre: (p.city ?? "").trim(), zona: null };
}

function cifrasVacias(): CifrasGrupo {
  return { paradas: 0, visitas: 0, sinTecnico: 0, atrasadas: 0, sinCoordenadas: 0 };
}

function sumarParada(c: CifrasGrupo, p: Parada): void {
  c.paradas += 1;
  c.visitas += p.visitas.length;
  if (p.visitas.some((v) => !v.technician_user_id)) c.sinTecnico += 1;
  if (p.atrasada) c.atrasadas += 1;
  if (!p.tiene_coordenadas) c.sinCoordenadas += 1;
}

/**
 * Agrupa las paradas por zona / municipio / «Sin localizar» con sus cifras.
 * Las zonas activas salen siempre (aunque no tengan paradas: así se ve que la
 * zona existe y está vacía), ordenadas por nombre; después los municipios
 * (más paradas primero) y al final «Sin localizar».
 * Cada parada va a UN grupo: la suma de los grupos = el total.
 */
export function resumirPorZonas(
  paradas: Parada[],
  zonas: ZonaServicio[],
  periodo: { desde: string; hastaExclusiva: string },
): ResumenRutas {
  const semanas = semanasDelPeriodo(periodo.desde, periodo.hastaExclusiva);
  const grupos = new Map<string, GrupoRuta>();
  const cps = new Map<string, Map<string, number>>();

  const nuevo = (clave: string, tipo: TipoGrupo, nombre: string, weekdays: number[]): GrupoRuta => ({
    clave,
    tipo,
    nombre,
    weekdays,
    codigosPostales: [],
    paradas: [],
    cifras: cifrasVacias(),
    semanas: semanas.map((s) => ({ semana: s, paradas: 0 })),
  });

  for (const z of zonas) {
    if (z.active === false) continue;
    const clave = `zona:${z.id}`;
    grupos.set(clave, nuevo(clave, "zona", z.name, [...(z.weekdays ?? [])].sort((a, b) => a - b)));
  }

  const totales = cifrasVacias();
  for (const p of paradas) {
    const g = grupoDeParada(p, zonas);
    let grupo = grupos.get(g.clave);
    if (!grupo) {
      grupo = nuevo(g.clave, g.tipo, g.nombre, []);
      grupos.set(g.clave, grupo);
    }
    grupo.paradas.push(p);
    sumarParada(grupo.cifras, p);
    sumarParada(totales, p);
    if (!p.atrasada) {
      const lunes = lunesDeSemana(p.dia);
      const s = grupo.semanas.find((x) => x.semana === lunes);
      if (s) s.paradas += 1;
    }
    const cp = normalizarCp(p.postal_code);
    if (cp && g.tipo !== "sin_localizar") {
      const m = cps.get(g.clave) ?? new Map<string, number>();
      m.set(cp, (m.get(cp) ?? 0) + 1);
      cps.set(g.clave, m);
    }
  }

  for (const [clave, m] of cps) {
    const g = grupos.get(clave);
    if (!g) continue;
    g.codigosPostales = [...m.entries()]
      .map(([cp, n]) => ({ cp, paradas: n }))
      .sort((a, b) => b.paradas - a.paradas || a.cp.localeCompare(b.cp));
  }

  const peso = (t: TipoGrupo) => (t === "zona" ? 0 : t === "municipio" ? 1 : 2);
  const lista = [...grupos.values()].sort((a, b) => {
    if (a.tipo !== b.tipo) return peso(a.tipo) - peso(b.tipo);
    if (a.tipo === "municipio" && a.cifras.paradas !== b.cifras.paradas) {
      return b.cifras.paradas - a.cifras.paradas;
    }
    return a.nombre.localeCompare(b.nombre, "es");
  });
  return { grupos: lista, totales, semanas };
}

/**
 * Pie del detalle: clientes con equipo activo y sin ninguna visita pendiente,
 * contados en el grupo de su dirección (un cliente cuenta una vez, en el
 * grupo de su primera dirección de la lista). Solo lectura: no crea nada.
 */
export function contarSinVisitaPorGrupo(
  clientes: { customer_id: string; address_id: string | null; postal_code: string | null; city: string | null }[],
  conVisitaPendiente: Set<string>,
  zonas: ZonaServicio[],
): Map<string, number> {
  const vistos = new Set<string>();
  const out = new Map<string, number>();
  for (const c of clientes) {
    if (conVisitaPendiente.has(c.customer_id) || vistos.has(c.customer_id)) continue;
    vistos.add(c.customer_id);
    const g = grupoDeParada(c, zonas);
    out.set(g.clave, (out.get(g.clave) ?? 0) + 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Asignación en lote
// ---------------------------------------------------------------------------

export type MotivoOmitida = "no_encontrada" | "estado" | "ya_asignada";

/**
 * Decide qué visitas pedidas se pueden asignar. `filas` son las leídas en
 * servidor CON el filtro de empresa: un id de otra empresa no aparece y queda
 * «no_encontrada» (nunca se escribe).
 */
export function clasificarParaAsignar(
  idsPedidos: string[],
  filas: { id: string; status: string; technician_user_id: string | null }[],
  tecnicoId: string,
): { aplicables: string[]; omitidas: { id: string; motivo: MotivoOmitida }[] } {
  const porId = new Map(filas.map((f) => [f.id, f]));
  const aplicables: string[] = [];
  const omitidas: { id: string; motivo: MotivoOmitida }[] = [];
  for (const id of new Set(idsPedidos)) {
    const f = porId.get(id);
    if (!f) omitidas.push({ id, motivo: "no_encontrada" });
    else if (!(ESTADOS_ASIGNABLES as readonly string[]).includes(f.status))
      omitidas.push({ id, motivo: "estado" });
    else if (f.technician_user_id === tecnicoId) omitidas.push({ id, motivo: "ya_asignada" });
    else aplicables.push(id);
  }
  return { aplicables, omitidas };
}

/** Texto del aviso único al técnico. Fechas ya formateadas. */
export function textoAvisoLote(n: number, primera: string, ultima: string): { title: string; body: string } {
  if (n === 1) {
    return {
      title: "Mantenimiento asignado",
      body: `Se te ha asignado un mantenimiento para el ${primera}. Revisa /mantenimientos.`,
    };
  }
  const rango = primera === ultima ? `para el ${primera}` : `entre el ${primera} y el ${ultima}`;
  return {
    title: `${n} mantenimientos asignados`,
    body: `Se te han asignado ${n} mantenimientos ${rango}. Revisa /mantenimientos.`,
  };
}

// ---------------------------------------------------------------------------
// Quitar técnico en lote
// ---------------------------------------------------------------------------

export type MotivoOmitidaQuitar = "no_encontrada" | "estado" | "sin_tecnico";

/**
 * Qué visitas pedidas pueden quedarse sin técnico: de esta empresa (las de
 * otra no llegan en `filas`), en estado asignable y con técnico puesto.
 */
export function clasificarParaQuitar(
  idsPedidos: string[],
  filas: { id: string; status: string; technician_user_id: string | null }[],
): { aplicables: string[]; omitidas: { id: string; motivo: MotivoOmitidaQuitar }[] } {
  const porId = new Map(filas.map((f) => [f.id, f]));
  const aplicables: string[] = [];
  const omitidas: { id: string; motivo: MotivoOmitidaQuitar }[] = [];
  for (const id of new Set(idsPedidos)) {
    const f = porId.get(id);
    if (!f) omitidas.push({ id, motivo: "no_encontrada" });
    else if (!(ESTADOS_ASIGNABLES as readonly string[]).includes(f.status))
      omitidas.push({ id, motivo: "estado" });
    else if (!f.technician_user_id) omitidas.push({ id, motivo: "sin_tecnico" });
    else aplicables.push(id);
  }
  return { aplicables, omitidas };
}

/** Texto del aviso al técnico que pierde visitas. Fechas ya formateadas. */
export function textoAvisoQuitadas(n: number, primera: string, ultima: string): { title: string; body: string } {
  if (n === 1) {
    return {
      title: "Mantenimiento retirado",
      body: `Ya no tienes asignado el mantenimiento del ${primera}.`,
    };
  }
  const rango = primera === ultima ? `del ${primera}` : `entre el ${primera} y el ${ultima}`;
  return {
    title: `${n} mantenimientos retirados`,
    body: `Ya no tienes asignados ${n} mantenimientos ${rango}.`,
  };
}

// ---------------------------------------------------------------------------
// Correo de confirmación de cita en lote
// ---------------------------------------------------------------------------

/** Si el cliente ya recibió la petición de confirmación hace menos de esto, no se repite. */
export const DIAS_CORREO_RECIENTE = 7;

export type MotivoOmitidaCorreo =
  | "no_encontrada"
  | "estado"
  | "pasada"
  | "reciente"
  | "sin_email"
  | "sin_consentimiento"
  | "sin_token"
  | "sin_plantilla"
  | "fallo_envio";

export const TEXTO_MOTIVO_CORREO: Record<MotivoOmitidaCorreo, string> = {
  no_encontrada: "no encontrada",
  estado: "ya no está pendiente",
  pasada: "fecha ya pasada",
  reciente: `correo enviado hace menos de ${DIAS_CORREO_RECIENTE} días`,
  sin_email: "cliente sin email",
  sin_consentimiento: "sin consentimiento de datos",
  sin_token: "no se pudo crear el enlace",
  sin_plantilla: "falta la plantilla",
  fallo_envio: "fallo al enviar",
};

/**
 * Qué visitas pueden recibir el correo «confirma tu visita»: de esta empresa,
 * por confirmar o confirmadas, con fecha futura y sin petición reciente
 * (`customer_reminder_sent_at`, que comparte con el cron de 14 días).
 */
export function clasificarParaCorreo(
  idsPedidos: string[],
  filas: { id: string; status: string; scheduled_at: string | null; customer_reminder_sent_at: string | null }[],
  ahoraMs: number,
): { aplicables: string[]; omitidas: { id: string; motivo: MotivoOmitidaCorreo }[] } {
  const porId = new Map(filas.map((f) => [f.id, f]));
  const aplicables: string[] = [];
  const omitidas: { id: string; motivo: MotivoOmitidaCorreo }[] = [];
  const limiteReciente = ahoraMs - DIAS_CORREO_RECIENTE * 86400000;
  for (const id of new Set(idsPedidos)) {
    const f = porId.get(id);
    if (!f) omitidas.push({ id, motivo: "no_encontrada" });
    else if (!(ESTADOS_ASIGNABLES as readonly string[]).includes(f.status))
      omitidas.push({ id, motivo: "estado" });
    else if (!f.scheduled_at || Date.parse(f.scheduled_at) <= ahoraMs) omitidas.push({ id, motivo: "pasada" });
    else if (f.customer_reminder_sent_at && Date.parse(f.customer_reminder_sent_at) > limiteReciente)
      omitidas.push({ id, motivo: "reciente" });
    else aplicables.push(id);
  }
  return { aplicables, omitidas };
}

/** «cliente sin email: 3 · fecha ya pasada: 1» para el aviso de resultado. */
export function resumenOmitidas(omitidas: { motivo: MotivoOmitidaCorreo }[]): string {
  const cuenta = new Map<MotivoOmitidaCorreo, number>();
  for (const o of omitidas) cuenta.set(o.motivo, (cuenta.get(o.motivo) ?? 0) + 1);
  return [...cuenta.entries()].map(([m, n]) => `${TEXTO_MOTIVO_CORREO[m]}: ${n}`).join(" · ");
}
