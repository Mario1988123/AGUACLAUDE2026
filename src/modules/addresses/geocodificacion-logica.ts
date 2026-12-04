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
}

/** Filtro PostgREST (`.or(...)`) de las direcciones que tocan esta noche. */
export function filtroPendientes(ahora: Date): string {
  const limite = new Date(ahora.getTime() - DIAS_ENTRE_INTENTOS * 86_400_000).toISOString();
  return [
    "and(geo_source.is.null,geo_intentado_at.is.null)",
    `and(geo_source.is.null,geo_intentado_at.lt.${limite})`,
    "and(geo_source.eq.none,geo_intentado_at.is.null)",
  ].join(",");
}

/** ¿Hay datos suficientes para buscarla? Calle y (CP o población). */
export function esGeocodificable(d: Pick<DireccionPendiente, "street" | "postal_code" | "city">): boolean {
  return !!d.street?.trim() && (!!d.postal_code?.trim() || !!d.city?.trim());
}

export type ResultadoIntento =
  | { tipo: "exacta"; lat: number; lng: number }
  /** Solo la calle o el pueblo: no se guarda (la regla de negocio pide la casa). */
  | { tipo: "aproximada" }
  | { tipo: "nada" };

/**
 * Qué escribir en la dirección tras un intento. Los intentos de la cola
 * antigua no cuentan (empieza de cero si nunca la intentó la nueva).
 */
export function cambiosTrasIntento(
  d: Pick<DireccionPendiente, "geo_retries" | "geo_intentado_at">,
  r: ResultadoIntento,
  ahora: Date,
): Record<string, unknown> {
  const cuando = ahora.toISOString();
  if (r.tipo === "exacta") {
    return { latitude: r.lat, longitude: r.lng, geo_source: "geocoded", geo_retries: 0, geo_intentado_at: cuando };
  }
  const previos = d.geo_intentado_at ? (d.geo_retries ?? 0) : 0;
  const intentos = previos + 1;
  return {
    geo_retries: intentos,
    geo_intentado_at: cuando,
    ...(intentos >= MAX_INTENTOS ? { geo_source: "none" } : { geo_source: null }),
  };
}

/** Estado legible para la lista de la oficina. */
export function estadoDireccionSinLocalizar(d: Pick<DireccionPendiente, "geo_source" | "geo_intentado_at" | "street" | "postal_code" | "city">): {
  clave: "no_encontrada" | "en_cola" | "incompleta";
  texto: string;
} {
  if (!esGeocodificable(d)) return { clave: "incompleta", texto: "Faltan calle o población" };
  if (d.geo_source === "none" && d.geo_intentado_at) return { clave: "no_encontrada", texto: "No la encuentra el mapa" };
  return { clave: "en_cola", texto: "Pendiente de localizar esta noche" };
}
