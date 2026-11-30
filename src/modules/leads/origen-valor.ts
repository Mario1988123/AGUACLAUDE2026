/**
 * Orígenes de lead: los del sistema (enum app.lead_origin) + los propios de
 * cada empresa (tabla lead_origenes). Lógica pura, sirve en cliente y servidor.
 *
 * En los <select> un origen propio viaja como «propio:<uuid>». Al guardar:
 *   - propio → origin = 'other' + origen_id = uuid
 *   - del sistema → origin = valor + origen_id = null
 */
import { LEAD_ORIGIN, ORIGIN_LABEL } from "./schemas";

export type OrigenSistema = (typeof LEAD_ORIGIN)[number];

export interface OrigenPropio {
  id: string;
  nombre: string;
  activo: boolean;
  orden: number;
}

const PREFIJO = "propio:";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function valorOrigenPropio(id: string): string {
  return `${PREFIJO}${id}`;
}

/** Valor del <select> a partir de lo guardado en el lead. */
export function valorSelectOrigen(origin: string, origenId: string | null | undefined): string {
  return origenId ? valorOrigenPropio(origenId) : origin;
}

/**
 * Traduce el valor del <select> a columnas del lead. null si no es válido.
 */
export function leerValorOrigen(
  valor: string,
): { origin: OrigenSistema; origen_id: string | null } | null {
  if (valor.startsWith(PREFIJO)) {
    const id = valor.slice(PREFIJO.length);
    return UUID_RE.test(id) ? { origin: "other", origen_id: id } : null;
  }
  return (LEAD_ORIGIN as readonly string[]).includes(valor)
    ? { origin: valor as OrigenSistema, origen_id: null }
    : null;
}

export function esUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/**
 * Etiqueta visible: el nombre del origen propio si lo hay (aunque esté
 * desactivado: el lead lo conserva), y si no la del sistema.
 */
export function etiquetaOrigen(
  origin: string,
  origenId: string | null | undefined,
  nombresPropios: Record<string, string>,
): string {
  if (origenId && nombresPropios[origenId]) return nombresPropios[origenId]!;
  return ORIGIN_LABEL[origin as OrigenSistema] ?? origin;
}
