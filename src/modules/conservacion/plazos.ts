/**
 * Plazos de conservación (Mario 2026-12-04). Lógica pura, sin Supabase.
 *
 *  · Pruebas gratuitas que NO acabaron en venta: a los 12 meses de cerrarse se
 *    borran las firmas (ficheros incluidos) y el DNI del firmante. La prueba
 *    se conserva.
 *  · Fichajes: la ubicación se guarda 4 años; después se borran las coordenadas
 *    (el fichaje se conserva).
 *  · Chat interno: los mensajes con más de 2 años se borran, con sus adjuntos.
 *  · Leads perdidos: NO se borran nunca (ver leads/visibilidad-perdidos.ts).
 *
 * Las purgas las hace el cron diario por empresa y en lotes
 * (conservacion/purgas-servidor.ts). Son idempotentes: lo ya purgado deja de
 * cumplir el filtro.
 */

export const MESES_FIRMAS_PRUEBA_SIN_VENTA = 12;
export const ANIOS_UBICACION_FICHAJES = 4;
export const ANIOS_MENSAJES_CHAT = 2;

/** Estados de una prueba cerrada que pueden no haber acabado en venta. */
export const ESTADOS_PRUEBA_CERRADA_SIN_VENTA = ["rejected", "removed", "expired"] as const;

/** Resta meses en UTC (el 31 de un mes corto cae en el último día). */
export function restarMeses(fecha: Date, meses: number): Date {
  const d = new Date(fecha.getTime());
  const dia = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - meses);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dia, ultimo));
  return d;
}

export interface CortesConservacion {
  firmasPrueba: Date;
  ubicacionFichajes: Date;
  mensajesChat: Date;
}

export function cortesConservacion(ahora: Date = new Date()): CortesConservacion {
  return {
    firmasPrueba: restarMeses(ahora, MESES_FIRMAS_PRUEBA_SIN_VENTA),
    ubicacionFichajes: restarMeses(ahora, ANIOS_UBICACION_FICHAJES * 12),
    mensajesChat: restarMeses(ahora, ANIOS_MENSAJES_CHAT * 12),
  };
}

export interface PruebaConservacion {
  status: string;
  decided_outcome: string | null;
  generated_contract_id: string | null;
  decided_at: string | null;
  removed_at: string | null;
  expires_at: string | null;
  updated_at: string | null;
  customer_signature_path: string | null;
  representative_signature_path: string | null;
  customer_signer_tax_id: string | null;
}

/**
 * Fecha en que se cerró una prueba SIN venta, o null si no aplica (sigue
 * abierta, se la quedó o generó contrato). «Caducada» (expired) cuenta desde
 * que caducó: a los 12 meses de eso ya no va a acabar en venta.
 */
export function cierrePruebaSinVenta(p: PruebaConservacion): string | null {
  if (!(ESTADOS_PRUEBA_CERRADA_SIN_VENTA as readonly string[]).includes(p.status)) return null;
  if (p.decided_outcome === "accepted" || p.generated_contract_id) return null;
  return p.decided_at ?? p.removed_at ?? p.expires_at ?? p.updated_at ?? null;
}

export function tieneDatosFirma(p: PruebaConservacion): boolean {
  return !!(p.customer_signature_path || p.representative_signature_path || p.customer_signer_tax_id);
}

/** ¿Toca borrar firma y DNI de esta prueba? */
export function pruebaPurgable(p: PruebaConservacion, corte: Date): boolean {
  if (!tieneDatosFirma(p)) return false;
  const cierre = cierrePruebaSinVenta(p);
  if (!cierre) return false;
  const t = new Date(cierre).getTime();
  return Number.isFinite(t) && t < corte.getTime();
}

/** Rutas del bucket free-trial-signatures que hay que borrar. */
export function rutasFirmas(p: Pick<PruebaConservacion, "customer_signature_path" | "representative_signature_path">): string[] {
  return [p.customer_signature_path, p.representative_signature_path].filter((r): r is string => !!r);
}
