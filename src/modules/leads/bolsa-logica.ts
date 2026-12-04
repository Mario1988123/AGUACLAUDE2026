/**
 * Bolsa de leads trabajable (investigación 2026-12-03, A4). Lógica pura:
 * filtros, reparto por turnos y permisos. Sin Supabase, para poder probarla.
 *
 * Bolsa = leads abiertos (ESTADOS_LEAD_ABIERTO) sin comercial asignado.
 */

export interface LeadBolsa {
  id: string;
  nombre: string;
  origen: string; // valor del filtro: «web», «referral»… o «propio:<uuid>»
  origen_nombre: string;
  created_at: string;
  status: string;
  codigo_postal: string | null;
  poblacion: string | null;
  provincia: string | null;
}

export interface FiltrosBolsa {
  /** Código postal (por prefijo: «28» = provincia de Madrid) o población/provincia. */
  zona?: string | null;
  origen?: string | null;
  /** Días mínimos en la bolsa (antigüedad desde el alta del lead). */
  dias_min?: number | null;
  /** Días máximos (para «los recientes»). */
  dias_max?: number | null;
}

const DIA_MS = 86_400_000;

export function diasDesde(iso: string, ahora: Date = new Date()): number {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((ahora.getTime() - t) / DIA_MS));
}

/** Quita tildes y pasa a minúsculas para comparar poblaciones. */
export function normalizarTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/** ¿El lead encaja en la zona? Dígitos = prefijo de código postal; texto = población o provincia. */
export function encajaZona(lead: Pick<LeadBolsa, "codigo_postal" | "poblacion" | "provincia">, zona: string): boolean {
  const z = zona.trim();
  if (!z) return true;
  if (/^\d{1,5}$/.test(z)) {
    return !!lead.codigo_postal && lead.codigo_postal.replace(/\s/g, "").startsWith(z);
  }
  const n = normalizarTexto(z);
  return (
    (!!lead.poblacion && normalizarTexto(lead.poblacion).includes(n)) ||
    (!!lead.provincia && normalizarTexto(lead.provincia).includes(n))
  );
}

export function filtrarBolsa(leads: LeadBolsa[], f: FiltrosBolsa, ahora: Date = new Date()): LeadBolsa[] {
  return leads.filter((l) => {
    if (f.zona && !encajaZona(l, f.zona)) return false;
    if (f.origen && l.origen !== f.origen) return false;
    const dias = diasDesde(l.created_at, ahora);
    if (f.dias_min != null && Number.isFinite(f.dias_min) && dias < f.dias_min) return false;
    if (f.dias_max != null && Number.isFinite(f.dias_max) && dias > f.dias_max) return false;
    return true;
  });
}

/** Lee los filtros de la URL sin fiarse de lo que llegue. */
export function leerFiltrosBolsa(sp: Record<string, string | undefined>): FiltrosBolsa {
  const num = (v: string | undefined) => {
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 3650 ? Math.floor(n) : null;
  };
  const zona = (sp.zona ?? "").trim().slice(0, 60) || null;
  const origen = (sp.origen ?? "").trim().slice(0, 60) || null;
  return { zona, origen, dias_min: num(sp.dias_min), dias_max: num(sp.dias_max) };
}

/**
 * Reparto por turnos: el primer lead al primer comercial, el segundo al
 * segundo… y vuelta a empezar. Los leads van en el orden recibido (la
 * pantalla los manda del más antiguo al más nuevo, así nadie se queda solo
 * con los viejos). Devuelve un mapa comercial → leads.
 */
export function repartirPorTurnos(leadIds: string[], comerciales: string[]): Map<string, string[]> {
  const unicos = Array.from(new Set(comerciales.filter(Boolean)));
  const reparto = new Map<string, string[]>();
  if (unicos.length === 0) return reparto;
  for (const c of unicos) reparto.set(c, []);
  const vistos = new Set<string>();
  let i = 0;
  for (const id of leadIds) {
    if (vistos.has(id)) continue;
    vistos.add(id);
    reparto.get(unicos[i % unicos.length]!)!.push(id);
    i += 1;
  }
  return reparto;
}

type SesionRoles = { is_superadmin: boolean; roles: string[] };

/** Reparte la bolsa: admin de empresa y director comercial (A4). */
export function puedeRepartirBolsa(s: SesionRoles): boolean {
  return s.is_superadmin || s.roles.includes("company_admin") || s.roles.includes("commercial_director");
}

/** Roles que pueden pulsar «Me lo quedo» (si la empresa lo permite). */
export const ROLES_AUTOSERVICIO = ["sales_rep", "telemarketer", "commercial_director", "telemarketing_director"];

export function puedeQuedarseLeads(s: SesionRoles, autoservicioActivo: boolean): boolean {
  if (!autoservicioActivo) return false;
  return s.roles.some((r) => ROLES_AUTOSERVICIO.includes(r));
}

/** Texto del resumen tras repartir («3 a Ana, 2 a Luis»). */
export function resumenReparto(reparto: Map<string, string[]>, nombres: Map<string, string>): string {
  return Array.from(reparto.entries())
    .filter(([, ids]) => ids.length > 0)
    .map(([u, ids]) => `${ids.length} a ${nombres.get(u) ?? "comercial"}`)
    .join(", ");
}
