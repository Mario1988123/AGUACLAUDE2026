/**
 * Panel de adopción del superadmin (investigación 2026-12-03, E2). Lógica pura.
 *
 * «Activo» = último acceso (el más reciente entre `user_profiles.last_login_at`
 * y `auth.users.last_sign_in_at`) dentro de los últimos 7 o 30 días.
 */

export const DIA_MS = 86_400_000;

export const ETIQUETA_ROL: Record<string, string> = {
  company_admin: "Admin",
  commercial_director: "Dir. comercial",
  technical_director: "Dir. técnico",
  telemarketing_director: "Dir. telemarketing",
  sales_rep: "Comercial",
  telemarketer: "Teleoperador",
  installer: "Técnico",
};

export interface UsuarioAdopcion {
  user_id: string;
  company_id: string;
  roles: string[];
  /** ISO del último acceso conocido (o null si nunca). */
  ultimo_acceso: string | null;
}

export interface CifrasActivos {
  total: number;
  activos7: number;
  activos30: number;
}

export interface ResumenEmpresaActivos extends CifrasActivos {
  porRol: Record<string, CifrasActivos>;
}

/** El más reciente de varios ISO (ignora nulos y fechas no válidas). */
export function masReciente(...fechas: Array<string | null | undefined>): string | null {
  let mejor: number | null = null;
  for (const f of fechas) {
    if (!f) continue;
    const t = new Date(f).getTime();
    if (Number.isNaN(t)) continue;
    if (mejor === null || t > mejor) mejor = t;
  }
  return mejor === null ? null : new Date(mejor).toISOString();
}

export function activoEnDias(ultimo: string | null, ahora: Date, dias: number): boolean {
  if (!ultimo) return false;
  const t = new Date(ultimo).getTime();
  return !Number.isNaN(t) && ahora.getTime() - t <= dias * DIA_MS;
}

function sumar(c: CifrasActivos, ultimo: string | null, ahora: Date) {
  c.total += 1;
  if (activoEnDias(ultimo, ahora, 7)) c.activos7 += 1;
  if (activoEnDias(ultimo, ahora, 30)) c.activos30 += 1;
}

/** Activos 7/30 días por empresa y, dentro, por rol (un usuario cuenta en cada rol que tenga). */
export function resumirActivos(usuarios: UsuarioAdopcion[], ahora: Date): Map<string, ResumenEmpresaActivos> {
  const out = new Map<string, ResumenEmpresaActivos>();
  for (const u of usuarios) {
    let r = out.get(u.company_id);
    if (!r) {
      r = { total: 0, activos7: 0, activos30: 0, porRol: {} };
      out.set(u.company_id, r);
    }
    sumar(r, u.ultimo_acceso, ahora);
    const roles = u.roles.length ? Array.from(new Set(u.roles)) : ["sin_rol"];
    for (const rol of roles) {
      const c = (r.porRol[rol] ??= { total: 0, activos7: 0, activos30: 0 });
      sumar(c, u.ultimo_acceso, ahora);
    }
  }
  return out;
}

// ─── Acciones clave por semana ───────────────────────────────────────────

export const TIPOS_ACCION = [
  "leads",
  "pruebas",
  "propuestas",
  "contratos",
  "instalaciones",
  "mantenimientos",
] as const;
export type TipoAccion = (typeof TIPOS_ACCION)[number];

export const ETIQUETA_ACCION: Record<TipoAccion, string> = {
  leads: "Leads",
  pruebas: "Pruebas",
  propuestas: "Propuestas",
  contratos: "Contratos firmados",
  instalaciones: "Instalaciones cerradas",
  mantenimientos: "Mantenimientos cerrados",
};

/** Lunes (UTC, AAAA-MM-DD) de la semana de una fecha. */
export function lunesDe(fecha: Date): string {
  const d = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // 0 = lunes
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Lunes de las últimas `n` semanas, de la más antigua a la actual. */
export function ultimasSemanas(ahora: Date, n: number): string[] {
  const actual = new Date(`${lunesDe(ahora)}T00:00:00.000Z`);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(actual);
    d.setUTCDate(d.getUTCDate() - i * 7);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export interface AccionFechada {
  company_id: string;
  tipo: TipoAccion;
  fecha: string;
}

export type ConteoSemanal = Record<TipoAccion, number[]>;

function conteoVacio(n: number): ConteoSemanal {
  return Object.fromEntries(TIPOS_ACCION.map((t) => [t, Array(n).fill(0)])) as ConteoSemanal;
}

/** Cuenta acciones por empresa, tipo y semana. Las de fuera del rango se ignoran. */
export function contarPorSemana(acciones: AccionFechada[], semanas: string[]): Map<string, ConteoSemanal> {
  const indice = new Map(semanas.map((s, i) => [s, i]));
  const out = new Map<string, ConteoSemanal>();
  for (const a of acciones) {
    const t = new Date(a.fecha);
    if (Number.isNaN(t.getTime())) continue;
    const i = indice.get(lunesDe(t));
    if (i === undefined) continue;
    let c = out.get(a.company_id);
    if (!c) {
      c = conteoVacio(semanas.length);
      out.set(a.company_id, c);
    }
    c[a.tipo][i]! += 1;
  }
  return out;
}

// ─── Crons ───────────────────────────────────────────────────────────────

export type EstadoCron = "ok" | "con_errores" | "sin_terminar" | "no_ejecutado" | "sin_datos";

export const ETIQUETA_ESTADO_CRON: Record<EstadoCron, string> = {
  ok: "Bien",
  con_errores: "Con errores",
  sin_terminar: "No terminó",
  no_ejecutado: "No se ejecutó",
  sin_datos: "Sin datos",
};

/**
 * Estado de un cron a partir de su última ejecución y de los problemas que ve
 * el vigilante (`problemasDeCron`). Lo más grave manda.
 */
export function estadoCron(
  ultima: { ended_at: string | null; ok: boolean | null; errors_count: number | null } | null,
  tiposProblema: string[],
): EstadoCron {
  if (tiposProblema.includes("sin_ejecutar")) return "no_ejecutado";
  if (tiposProblema.includes("sin_fin")) return "sin_terminar";
  if (!ultima) return "sin_datos";
  if (tiposProblema.includes("fallo") || ultima.ok === false || (ultima.errors_count ?? 0) > 0) {
    return "con_errores";
  }
  return "ok";
}
