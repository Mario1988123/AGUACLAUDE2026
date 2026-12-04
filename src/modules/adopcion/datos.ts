import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { cronsEsperados } from "@/shared/lib/cron/vigilante";
import { problemasDeCron, VENTANA_REVISION_MS, type FilaCronRun } from "@/shared/lib/cron/vigilante-logica";
import {
  contarPorSemana,
  estadoCron,
  masReciente,
  resumirActivos,
  ultimasSemanas,
  type AccionFechada,
  type ConteoSemanal,
  type EstadoCron,
  type ResumenEmpresaActivos,
  type TipoAccion,
  type UsuarioAdopcion,
} from "./logica";

/**
 * Datos del panel de adopción (E2, 2026-12-04). Solo superadmin (lo comprueba
 * la página). Cliente admin: lee todas las empresas a propósito.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export const SEMANAS_PANEL = 8;

export interface EmpresaAdopcion {
  id: string;
  nombre: string;
  estado: string;
  activos: ResumenEmpresaActivos;
  semanal: ConteoSemanal | null;
  /** Último acceso de cualquier usuario de la empresa. */
  ultimoAcceso: string | null;
}

export interface ErrorReciente {
  id: string;
  empresa: string | null;
  ruta: string | null;
  mensaje: string;
  gravedad: string | null;
  estado: string | null;
  veces: number;
  ultimaVez: string;
}

export interface CronPanel {
  job: string;
  horario: string;
  ultimaEjecucion: string | null;
  duracionMs: number | null;
  estado: EstadoCron;
  detalle: string | null;
  fallos24h: number;
}

export interface PanelAdopcion {
  generadoEn: string;
  semanas: string[];
  empresas: EmpresaAdopcion[];
  errores: ErrorReciente[];
  crons: CronPanel[];
  /** true si no se pudo leer auth.users (el «activo» sale solo de last_login_at). */
  sinDatosAuth: boolean;
}

async function ultimosAccesosAuth(admin: Admin): Promise<Map<string, string | null> | null> {
  const out = new Map<string, string | null>();
  try {
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new Error(error.message);
      const users = (data?.users ?? []) as Array<{ id: string; last_sign_in_at?: string | null }>;
      for (const u of users) out.set(u.id, u.last_sign_in_at ?? null);
      if (users.length < 200) break;
    }
    return out;
  } catch (e) {
    console.error("[adopcion] listUsers:", e instanceof Error ? e.message : e);
    return null;
  }
}

async function acciones(admin: Admin, desdeIso: string): Promise<AccionFechada[]> {
  const fuentes: Array<{ tabla: string; columna: string; tipo: TipoAccion; filtro?: (q: Admin) => Admin }> = [
    { tabla: "leads", columna: "created_at", tipo: "leads", filtro: (q) => q.is("deleted_at", null) },
    { tabla: "free_trials", columna: "created_at", tipo: "pruebas", filtro: (q) => q.is("deleted_at", null) },
    { tabla: "proposals", columna: "created_at", tipo: "propuestas", filtro: (q) => q.is("deleted_at", null) },
    { tabla: "contracts", columna: "signed_at", tipo: "contratos", filtro: (q) => q.is("deleted_at", null) },
    { tabla: "installations", columna: "completed_at", tipo: "instalaciones", filtro: (q) => q.is("deleted_at", null) },
    { tabla: "maintenance_jobs", columna: "completed_at", tipo: "mantenimientos" },
  ];
  const listas = await Promise.all(
    fuentes.map(async (f) => {
      try {
        const filas = await fetchAllRows<Record<string, string>>(
          (from, to) => {
            let q = admin
              .from(f.tabla)
              .select(`id, company_id, ${f.columna}`)
              .gte(f.columna, desdeIso);
            if (f.filtro) q = f.filtro(q);
            return q.order(f.columna, { ascending: true }).order("id", { ascending: true }).range(from, to);
          },
          { maxRows: 50_000, label: `adopcion-${f.tabla}` },
        );
        return filas.map((r) => ({ company_id: r.company_id!, tipo: f.tipo, fecha: r[f.columna]! }));
      } catch (e) {
        console.error(`[adopcion] ${f.tabla}:`, e instanceof Error ? e.message : e);
        return [] as AccionFechada[];
      }
    }),
  );
  return listas.flat();
}

async function crons(admin: Admin, ahora: Date): Promise<CronPanel[]> {
  const desde24 = new Date(ahora.getTime() - 24 * 3_600_000).toISOString();
  const desdeVentana = new Date(ahora.getTime() - VENTANA_REVISION_MS).toISOString();
  return Promise.all(
    cronsEsperados().map(async (c) => {
      const [ult, dia] = await Promise.all([
        admin
          .from("cron_runs")
          .select("job, started_at, ended_at, ok, errors_count, duration_ms")
          .eq("job", c.job)
          .order("started_at", { ascending: false })
          .limit(1),
        admin
          .from("cron_runs")
          .select("job, started_at, ended_at, ok, errors_count")
          .eq("job", c.job)
          .gte("started_at", desde24)
          .order("started_at", { ascending: false })
          .limit(500),
      ]);
      const ultima = ((ult.data ?? []) as Array<FilaCronRun & { duration_ms: number | null }>)[0] ?? null;
      const recientes = (dia.data ?? []) as FilaCronRun[];
      const problemas = problemasDeCron({
        job: c.job,
        horario: c.horario,
        ahora,
        ultimaFila: ultima,
        recientes: recientes.filter((r) => r.started_at >= desdeVentana),
      });
      return {
        job: c.job,
        horario: c.horario,
        ultimaEjecucion: ultima?.started_at ?? null,
        duracionMs: ultima?.duration_ms ?? null,
        estado: estadoCron(ultima, problemas.map((p) => p.tipo)),
        detalle: problemas[0]?.detalle ?? null,
        fallos24h: recientes.filter((r) => r.ended_at && (r.ok === false || (r.errors_count ?? 0) > 0)).length,
      };
    }),
  );
}

export async function leerPanelAdopcion(ahora: Date = new Date()): Promise<PanelAdopcion> {
  const admin: Admin = createAdminClient();
  const semanas = ultimasSemanas(ahora, SEMANAS_PANEL);
  const desdeSemanas = `${semanas[0]}T00:00:00.000Z`;

  const [empresasR, perfilesR, rolesR, auth, accionesLista, erroresR, cronsLista] = await Promise.all([
    admin.from("companies").select("id, name, status").order("name"),
    fetchAllRows<{ user_id: string; company_id: string | null; status: string | null; last_login_at: string | null }>(
      (from, to) =>
        admin
          .from("user_profiles")
          .select("user_id, company_id, status, last_login_at")
          .not("company_id", "is", null)
          .order("user_id")
          .range(from, to),
      { label: "adopcion-perfiles" },
    ),
    fetchAllRows<{ user_id: string; company_id: string; role_key: string }>(
      (from, to) =>
        admin
          .from("user_roles")
          .select("id, user_id, company_id, role_key")
          .is("revoked_at", null)
          .order("id")
          .range(from, to),
      { label: "adopcion-roles" },
    ),
    ultimosAccesosAuth(admin),
    acciones(admin, desdeSemanas),
    admin
      .from("error_reports")
      .select("id, company_id, route, message, severity, status, occurrences, last_seen_at, created_at")
      .order("last_seen_at", { ascending: false, nullsFirst: false })
      .limit(15),
    crons(admin, ahora),
  ]);

  const empresas = (empresasR.data ?? []) as Array<{ id: string; name: string; status: string }>;
  const nombreEmpresa = new Map(empresas.map((e) => [e.id, e.name]));

  const rolesDe = new Map<string, string[]>();
  for (const r of rolesR) {
    const k = `${r.company_id}:${r.user_id}`;
    rolesDe.set(k, [...(rolesDe.get(k) ?? []), r.role_key]);
  }

  // Usuarios dados de baja o suspendidos no cuentan para la adopción.
  const usuarios: UsuarioAdopcion[] = perfilesR
    .filter((p) => p.company_id && p.status !== "suspended" && p.status !== "inactive")
    .map((p) => ({
      user_id: p.user_id,
      company_id: p.company_id!,
      roles: rolesDe.get(`${p.company_id}:${p.user_id}`) ?? [],
      ultimo_acceso: masReciente(p.last_login_at, auth?.get(p.user_id) ?? null),
    }));
  const activos = resumirActivos(usuarios, ahora);
  const semanal = contarPorSemana(accionesLista, semanas);
  const ultimoPorEmpresa = new Map<string, string | null>();
  for (const u of usuarios) {
    ultimoPorEmpresa.set(u.company_id, masReciente(ultimoPorEmpresa.get(u.company_id), u.ultimo_acceso));
  }

  return {
    generadoEn: ahora.toISOString(),
    semanas,
    sinDatosAuth: auth === null,
    empresas: empresas.map((e) => ({
      id: e.id,
      nombre: e.name,
      estado: e.status,
      activos: activos.get(e.id) ?? { total: 0, activos7: 0, activos30: 0, porRol: {} },
      semanal: semanal.get(e.id) ?? null,
      ultimoAcceso: ultimoPorEmpresa.get(e.id) ?? null,
    })),
    errores: ((erroresR.data ?? []) as Array<{
      id: string;
      company_id: string | null;
      route: string | null;
      message: string | null;
      severity: string | null;
      status: string | null;
      occurrences: number | null;
      last_seen_at: string | null;
      created_at: string;
    }>).map((r) => ({
      id: r.id,
      empresa: r.company_id ? (nombreEmpresa.get(r.company_id) ?? null) : null,
      ruta: r.route,
      mensaje: (r.message ?? "").slice(0, 200),
      gravedad: r.severity,
      estado: r.status,
      veces: r.occurrences ?? 1,
      ultimaVez: r.last_seen_at ?? r.created_at,
    })),
    crons: cronsLista,
  };
}
