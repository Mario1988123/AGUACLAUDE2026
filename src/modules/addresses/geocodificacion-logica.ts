/**
 * Cola nocturna de geocodificación (investigación 2026-12-03, A5). Lógica pura.
 *
 * Qué entra en la cola (direcciones sin coordenadas, sin borrar, con calle y
 * con CP o población):
 *  · nunca intentadas por la cola nueva (`geo_intentado_at` vacío), incluidas
 *    las que la cola antigua (solo Nominatim) dejó en `geo_source='none'`;
 *  · intentadas una vez sin éxito hace más de `DIAS_ENTRE_INTENTOS` días.
 * Tras `MAX_INTENTOS` fallos se marca `geo_source='none'` («no encontrada») y no
 * se reintenta: queda en la lista «Direcciones sin localizar» para la oficina.
 *
 * Aproximadas (Mario 2026-12-04): si el mapa solo encuentra la calle o el
 * pueblo, se guardan esas coordenadas marcadas en `geo_precision` ('calle' o
 * 'municipio') y se reintenta una vez más a la semana por si aparece el portal.
 * Las exactas mandan: nunca se pisa una exacta ni se empeora una aproximada.
 */

export const MAX_INTENTOS = 2;
export const DIAS_ENTRE_INTENTOS = 7;
/** Direcciones por noche como máximo (además del presupuesto de tiempo). */
export const LOTE_NOCHE = 150;

export interface DireccionPendiente {
  id: string;
  street: string | null;
  street_number: string | null;
  postal_code: string | null;
  city: string | null;
  province: string | null;
  geo_source: string | null;
  geo_retries: number | null;
  geo_intentado_at: string | null;
  latitude: number | null;
  geo_precision: string | null;
}

export type PrecisionAproximada = "calle" | "municipio";

/** Valores de `geo_precision` que significan «coordenadas aproximadas». */
export const PRECISIONES_APROXIMADAS: readonly PrecisionAproximada[] = ["calle", "municipio"];

export function esAproximada(geoPrecision: string | null | undefined): geoPrecision is PrecisionAproximada {
  return geoPrecision === "calle" || geoPrecision === "municipio";
}

/** Texto corto para la oficina («Ubicación aproximada: calle»). */
export function textoPrecision(geoPrecision: string | null | undefined): string | null {
  if (geoPrecision === "calle") return "Aproximada: centro de la calle";
  if (geoPrecision === "municipio") return "Aproximada: centro del pueblo";
  return null;
}

/**
 * Filtro PostgREST (`.or(...)`) de las direcciones que tocan esta noche: las
 * que no tienen coordenadas y las aproximadas que aún pueden mejorar.
 */
export function filtroPendientes(ahora: Date): string {
  const limite = new Date(ahora.getTime() - DIAS_ENTRE_INTENTOS * 86_400_000).toISOString();
  return [
    "and(latitude.is.null,geo_source.is.null,geo_intentado_at.is.null)",
    `and(latitude.is.null,geo_source.is.null,geo_intentado_at.lt.${limite})`,
    "and(latitude.is.null,geo_source.eq.none,geo_intentado_at.is.null)",
    `and(geo_precision.in.(${PRECISIONES_APROXIMADAS.join(",")}),geo_retries.lt.${MAX_INTENTOS},geo_intentado_at.lt.${limite})`,
  ].join(",");
}

/** ¿Hay datos suficientes para buscarla? Calle y (CP o población). */
export function esGeocodificable(d: Pick<DireccionPendiente, "street" | "postal_code" | "city">): boolean {
  return !!d.street?.trim() && (!!d.postal_code?.trim() || !!d.city?.trim());
}

export type ResultadoIntento =
  | { tipo: "exacta"; lat: number; lng: number }
  /** Solo la calle o el pueblo: se guarda marcada como aproximada (si trae coordenadas). */
  | { tipo: "aproximada"; precision: PrecisionAproximada; lat?: number; lng?: number }
  | { tipo: "nada" };

/** 0 = sin coordenadas · 1 municipio · 2 calle · 3 exacta o sin marcar (no se toca). */
function rangoActual(d: Pick<DireccionPendiente, "latitude" | "geo_precision">): number {
  if (d.latitude == null) return 0;
  if (d.geo_precision === "municipio") return 1;
  if (d.geo_precision === "calle") return 2;
  return 3;
}

function rangoAproximada(p: PrecisionAproximada): number {
  return p === "calle" ? 2 : 1;
}

/**
 * Qué escribir en la dirección tras un intento. Los intentos de la cola
 * antigua no cuentan (empieza de cero si nunca la intentó la nueva).
 */
export function cambiosTrasIntento(
  d: Pick<DireccionPendiente, "geo_retries" | "geo_intentado_at" | "latitude" | "geo_precision">,
  r: ResultadoIntento,
  ahora: Date,
): Record<string, unknown> {
  const cuando = ahora.toISOString();
  const actual = rangoActual(d);
  if (r.tipo === "exacta") {
    // Una exacta o sin marcar (chincheta a mano) no se toca nunca.
    if (actual === 3) return { geo_intentado_at: cuando };
    return {
      latitude: r.lat,
      longitude: r.lng,
      geo_source: "geocoded",
      geo_precision: "exacta",
      geo_retries: 0,
      geo_intentado_at: cuando,
    };
  }
  const previos = d.geo_intentado_at ? (d.geo_retries ?? 0) : 0;
  const intentos = previos + 1;
  if (
    r.tipo === "aproximada" &&
    typeof r.lat === "number" &&
    typeof r.lng === "number" &&
    rangoAproximada(r.precision) > actual
  ) {
    return {
      latitude: r.lat,
      longitude: r.lng,
      geo_source: "geocoded",
      geo_precision: r.precision,
      geo_retries: intentos,
      geo_intentado_at: cuando,
    };
  }
  // Ya tenía coordenadas (aproximadas): se quedan; solo cuenta el intento.
  if (actual > 0) return { geo_retries: intentos, geo_intentado_at: cuando };
  return {
    geo_retries: intentos,
    geo_intentado_at: cuando,
    ...(intentos >= MAX_INTENTOS ? { geo_source: "none" } : { geo_source: null }),
  };
}

/** Estado legible para la lista de la oficina. */
export function estadoDireccionSinLocalizar(
  d: Pick<DireccionPendiente, "geo_source" | "geo_intentado_at" | "street" | "postal_code" | "city"> & {
    latitude?: number | null;
    geo_precision?: string | null;
  },
): {
  clave: "no_encontrada" | "en_cola" | "incompleta" | "aproximada";
  texto: string;
} {
  if (d.latitude != null && esAproximada(d.geo_precision)) {
    return { clave: "aproximada", texto: textoPrecision(d.geo_precision)! };
  }
  if (!esGeocodificable(d)) return { clave: "incompleta", texto: "Faltan calle o población" };
  if (d.geo_source === "none" && d.geo_intentado_at) return { clave: "no_encontrada", texto: "No la encuentra el mapa" };
  return { clave: "en_cola", texto: "Pendiente de localizar esta noche" };
}

/** Días hacia delante en los que una visita de mantenimiento pendiente da prioridad a su dirección. */
export const DIAS_PRIORIDAD_VISITA = 90;

/**
 * Lote de la noche con prioridad (rutas de mantenimiento, diseño §6.4):
 * primero las direcciones con una visita pendiente en los próximos
 * DIAS_PRIORIDAD_VISITA días, después el resto por antigüedad, sin repetir y
 * sin pasar de `max`. Conserva el orden de cada lista.
 */
export function priorizarLote<T extends { id: string }>(prioritarias: T[], resto: T[], max: number): T[] {
  const out: T[] = [];
  const vistos = new Set<string>();
  for (const d of [...prioritarias, ...resto]) {
    if (out.length >= max) break;
    if (vistos.has(d.id)) continue;
    vistos.add(d.id);
    out.push(d);
  }
  return out;
}
