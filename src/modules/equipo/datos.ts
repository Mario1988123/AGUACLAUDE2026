/**
 * Datos del panel /equipo: cifras del mes por comercial e instalador.
 *
 * Petición de Infinity (audio 2026-11-30), plan en
 * docs/PLAN_PANEL_EQUIPO_E_INVENTARIO.md. Decisiones de Mario:
 *  - Acceso: superadmin, company_admin, commercial_director y technical_director.
 *    El director comercial solo ve comerciales; el técnico, solo instaladores; y
 *    los dos, solo a su equipo (resolveVisibleUserIds).
 *  - Comercial = rol sales_rep (los teleoperadores NO cuentan).
 *    Instalador = rol installer.
 *  - Retiradas = solo pruebas con status 'removed' (las rechazadas no).
 *
 * Módulo de servidor normal (NO "use server"): lo llama la página, no el cliente.
 * Usa el admin client y filtra SIEMPRE por company_id; el alcance por persona se
 * aplica aquí con la lista de visibles.
 */
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { resolveVisibleUserIds } from "@/shared/lib/auth/role-scope";
import type { SessionClaims } from "@/shared/lib/auth/session";
import { mesMadrid, rangoMesMadridUtc } from "@/modules/scheduling/fechas-madrid";
import { madridParts } from "@/shared/lib/format-date";

export type PerfilEquipo = "comercial" | "instalador";

/** Claves de cifra mensual (comparables mes a mes). */
export type ClaveCifra =
  | "leads"
  | "pruebas"
  | "ventas"
  | "ventas_cents"
  | "retiradas"
  | "instalaciones"
  | "mantenimientos"
  | "averias";

export type CifrasMes = Record<ClaveCifra, number>;

export interface PendienteEquipo {
  tipo: "cita" | "lead" | "prueba" | "instalacion" | "mantenimiento" | "averia";
  texto: string;
  fecha: string | null;
  href: string;
  vencido: boolean;
}

export interface PersonaEquipo {
  userId: string;
  nombre: string;
  avatarUrl: string | null;
  perfiles: PerfilEquipo[];
  /** Cifras por mes, clave "AAAA-MM", de los 6 meses que acaban en el elegido. */
  porMes: Record<string, CifrasMes>;
  leadsAbiertos: number;
  pendientes: number;
  /** Lista de pendientes (solo se rellena para la persona del detalle). */
  listaPendientes: PendienteEquipo[];
}

export interface PanelEquipo {
  mes: string; // "AAAA-MM"
  mesAnterior: string;
  meses: string[]; // 6 claves, de la más antigua a la elegida
  personas: PersonaEquipo[];
}

const ROLES_ACCESO = ["company_admin", "commercial_director", "technical_director"];

export function puedeVerEquipo(session: SessionClaims): boolean {
  return session.is_superadmin || session.roles.some((r) => ROLES_ACCESO.includes(r));
}

/** Qué perfiles ve cada sesión: el director comercial no ve instaladores y viceversa. */
function perfilesVisibles(session: SessionClaims): PerfilEquipo[] {
  if (session.is_superadmin || session.roles.includes("company_admin")) {
    return ["comercial", "instalador"];
  }
  const out: PerfilEquipo[] = [];
  if (session.roles.includes("commercial_director")) out.push("comercial");
  if (session.roles.includes("technical_director")) out.push("instalador");
  return out;
}

// ---------------------------------------------------------------- meses

const RE_MES = /^(\d{4})-(\d{2})$/;

export function claveMes(anio: number, mes: number): string {
  return `${anio}-${String(mes).padStart(2, "0")}`;
}

function partirMes(clave: string): { anio: number; mes: number } {
  const m = RE_MES.exec(clave);
  if (!m) throw new Error(`Mes no válido: ${clave}`);
  return { anio: Number(m[1]), mes: Number(m[2]) };
}

export function sumarMeses(clave: string, n: number): string {
  const { anio, mes } = partirMes(clave);
  const total = anio * 12 + (mes - 1) + n;
  return claveMes(Math.floor(total / 12), (total % 12) + 1);
}

/** Valida el ?mes= de la URL; si no vale o es futuro, el mes actual de Madrid. */
export function normalizarMes(valor: string | undefined | null): string {
  const hoy = mesMadrid();
  const actual = claveMes(hoy.anio, hoy.mes);
  if (!valor || !RE_MES.test(valor)) return actual;
  const { mes } = partirMes(valor);
  if (mes < 1 || mes > 12) return actual;
  return valor > actual ? actual : valor;
}

function mesDeInstante(instante: string): string {
  const p = madridParts(instante);
  return claveMes(p.year, p.month);
}

function cifrasVacias(): CifrasMes {
  return {
    leads: 0,
    pruebas: 0,
    ventas: 0,
    ventas_cents: 0,
    retiradas: 0,
    instalaciones: 0,
    mantenimientos: 0,
    averias: 0,
  };
}

function trocear<T>(lista: T[], tam = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tam) out.push(lista.slice(i, i + tam));
  return out;
}

function nombreParte(r: {
  legal_name?: string | null;
  trade_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
} | null): string | null {
  if (!r) return null;
  const persona = [r.first_name, r.last_name].filter(Boolean).join(" ").trim();
  return r.trade_name || r.legal_name || persona || null;
}

// ---------------------------------------------------------------- lectura

/**
 * Lee el panel del mes. `detalleUserId` rellena la lista de pendientes de esa
 * persona (solo si está entre las visibles).
 */
export async function leerPanelEquipo(
  session: SessionClaims,
  mes: string,
  detalleUserId: string | null,
): Promise<PanelEquipo> {
  const meses = Array.from({ length: 6 }, (_, i) => sumarMeses(mes, i - 5));
  const vacio: PanelEquipo = { mes, mesAnterior: sumarMeses(mes, -1), meses, personas: [] };
  const companyId = session.company_id;
  if (!companyId || !puedeVerEquipo(session)) return vacio;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // 1) Personas: roles sales_rep / installer vivos en la empresa.
  const perfilesOk = perfilesVisibles(session);
  const rolesBuscados: string[] = [];
  if (perfilesOk.includes("comercial")) rolesBuscados.push("sales_rep");
  if (perfilesOk.includes("instalador")) rolesBuscados.push("installer");
  if (rolesBuscados.length === 0) return vacio;

  const { data: rolesData, error: rolesErr } = await admin
    .from("user_roles")
    .select("user_id, role_key")
    .eq("company_id", companyId)
    .in("role_key", rolesBuscados)
    .is("revoked_at", null);
  // Un fallo aquí no puede acabar en «no hay comerciales»: mejor el error.
  if (rolesErr) throw new Error(`No se pudo leer el equipo: ${rolesErr.message}`);
  const perfilesPorUsuario = new Map<string, Set<PerfilEquipo>>();
  for (const r of (rolesData ?? []) as Array<{ user_id: string; role_key: string }>) {
    const set = perfilesPorUsuario.get(r.user_id) ?? new Set<PerfilEquipo>();
    set.add(r.role_key === "sales_rep" ? "comercial" : "instalador");
    perfilesPorUsuario.set(r.user_id, set);
  }

  const visibles = await resolveVisibleUserIds(session);
  let ids = Array.from(perfilesPorUsuario.keys());
  if (visibles) ids = ids.filter((id) => visibles.includes(id));
  if (ids.length === 0) return vacio;

  const { data: perfilesData, error: perfilesErr } = await admin
    .from("user_profiles")
    .select("user_id, full_name, display_name, avatar_url, status")
    .eq("company_id", companyId)
    .in("user_id", ids);
  if (perfilesErr) throw new Error(`No se pudieron leer los perfiles: ${perfilesErr.message}`);
  const perfilMap = new Map<
    string,
    { full_name: string | null; display_name: string | null; avatar_url: string | null; status: string | null }
  >();
  for (const p of (perfilesData ?? []) as Array<{
    user_id: string;
    full_name: string | null;
    display_name: string | null;
    avatar_url: string | null;
    status: string | null;
  }>) {
    perfilMap.set(p.user_id, p);
  }
  // Fuera los perfiles desactivados (si existe el perfil y no está activo ni invitado).
  ids = ids.filter((id) => {
    const st = perfilMap.get(id)?.status;
    return !st || st === "active" || st === "invited";
  });
  if (ids.length === 0) return vacio;
  const idSet = new Set(ids);

  // Acumulador por persona y mes.
  const porMes = new Map<string, Record<string, CifrasMes>>();
  for (const id of ids) {
    const m: Record<string, CifrasMes> = {};
    for (const k of meses) m[k] = cifrasVacias();
    porMes.set(id, m);
  }
  const sumar = (userId: string | null | undefined, instante: string | null, clave: ClaveCifra, n = 1) => {
    if (!userId || !instante || !idSet.has(userId)) return;
    const k = mesDeInstante(instante);
    const fila = porMes.get(userId)?.[k];
    if (fila) fila[clave] += n;
  };

  const primero = partirMes(meses[0]!);
  const ultimo = partirMes(mes);
  const desde = rangoMesMadridUtc(primero.anio, primero.mes).desde;
  const hasta = rangoMesMadridUtc(ultimo.anio, ultimo.mes).hasta;
  const ahora = new Date();
  const en7dias = new Date(ahora.getTime() + 7 * 86400000).toISOString();
  const ahoraIso = ahora.toISOString();

  const lista = `(${ids.join(",")})`;

  // 2) Lecturas en paralelo (todas acotadas por empresa).
  const [
    leadsAsignados,
    leadsAbiertos,
    pruebas,
    pruebasCaducan,
    ventas,
    instalaciones,
    mantenimientos,
    averias,
    citas,
    instPendientes,
    mantPendientes,
    averiasAbiertas,
  ] = await Promise.all([
    fetchAllRows<{ assigned_user_id: string; assigned_at: string | null; created_at: string }>(
      (from, to) =>
        admin
          .from("leads")
          .select("assigned_user_id, assigned_at, created_at")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .in("assigned_user_id", ids)
          .or(
            `and(assigned_at.gte.${desde},assigned_at.lt.${hasta}),and(assigned_at.is.null,created_at.gte.${desde},created_at.lt.${hasta})`,
          )
          .order("id")
          .range(from, to),
      { label: "equipo.leads" },
    ),
    fetchAllRows<{
      id: string;
      assigned_user_id: string;
      status: string;
      created_at: string;
      legal_name: string | null;
      trade_name: string | null;
      first_name: string | null;
      last_name: string | null;
    }>(
      (from, to) =>
        admin
          .from("leads")
          .select("id, assigned_user_id, status, created_at, legal_name, trade_name, first_name, last_name")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .in("assigned_user_id", ids)
          .in("status", ["new", "contacted", "proposal_created", "proposal_sent", "free_trial_proposed"])
          .order("id")
          .range(from, to),
      { label: "equipo.leads_abiertos" },
    ),
    fetchAllRows<{
      id: string;
      status: string;
      installed_at: string | null;
      removed_at: string | null;
      lead_id: string | null;
      customer_id: string | null;
      created_by: string | null;
    }>(
      (from, to) =>
        admin
          .from("free_trials")
          .select("id, status, installed_at, removed_at, lead_id, customer_id, created_by")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .or(
            `and(installed_at.gte.${desde},installed_at.lt.${hasta}),and(removed_at.gte.${desde},removed_at.lt.${hasta})`,
          )
          .order("id")
          .range(from, to),
      { label: "equipo.pruebas" },
    ),
    fetchAllRows<{
      id: string;
      reference_code: string | null;
      expires_at: string | null;
      lead_id: string | null;
      customer_id: string | null;
      created_by: string | null;
    }>(
      (from, to) =>
        admin
          .from("free_trials")
          .select("id, reference_code, expires_at, lead_id, customer_id, created_by")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .eq("status", "installed")
          .lt("expires_at", en7dias)
          .order("id")
          .range(from, to),
      { label: "equipo.pruebas_caducan" },
    ),
    fetchAllRows<{
      sales_user_id: string;
      contract_id: string | null;
      period_year: number;
      period_month: number;
      total_cents: number | null;
    }>(
      (from, to) =>
        admin
          .from("sales_records")
          .select("sales_user_id, contract_id, period_year, period_month, total_cents")
          .eq("company_id", companyId)
          .in("sales_user_id", ids)
          .gte("period_year", primero.anio)
          .lte("period_year", ultimo.anio)
          .order("id")
          .range(from, to),
      { label: "equipo.ventas" },
    ),
    fetchAllRows<{ installer_user_id: string; completed_at: string }>(
      (from, to) =>
        admin
          .from("installations")
          .select("installer_user_id, completed_at")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .eq("status", "completed")
          .in("installer_user_id", ids)
          .gte("completed_at", desde)
          .lt("completed_at", hasta)
          .order("id")
          .range(from, to),
      { label: "equipo.instalaciones" },
    ),
    fetchAllRows<{ technician_user_id: string; completed_at: string }>(
      (from, to) =>
        admin
          .from("maintenance_jobs")
          .select("technician_user_id, completed_at")
          .eq("company_id", companyId)
          .eq("status", "completed")
          .in("technician_user_id", ids)
          .gte("completed_at", desde)
          .lt("completed_at", hasta)
          .order("id")
          .range(from, to),
      { label: "equipo.mantenimientos" },
    ),
    fetchAllRows<{ assigned_user_id: string | null; resolved_by: string | null; resolved_at: string }>(
      (from, to) =>
        admin
          .from("incidents")
          .select("assigned_user_id, resolved_by, resolved_at")
          .eq("company_id", companyId)
          .in("status", ["resolved", "closed"])
          .or(`assigned_user_id.in.${lista},resolved_by.in.${lista}`)
          .gte("resolved_at", desde)
          .lt("resolved_at", hasta)
          .order("id")
          .range(from, to),
      { label: "equipo.averias" },
    ),
    // Pendientes: citas sin completar vencidas o de los próximos 7 días.
    fetchAllRows<{ id: string; assigned_user_id: string; title: string | null; starts_at: string }>(
      (from, to) =>
        admin
          .from("agenda_events")
          .select("id, assigned_user_id, title, starts_at")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .eq("status", "scheduled")
          .in("assigned_user_id", ids)
          .lt("starts_at", en7dias)
          .order("starts_at")
          .order("id")
          .range(from, to),
      { label: "equipo.citas" },
    ),
    fetchAllRows<{
      id: string;
      installer_user_id: string;
      reference_code: string | null;
      scheduled_at: string | null;
      status: string;
    }>(
      (from, to) =>
        admin
          .from("installations")
          .select("id, installer_user_id, reference_code, scheduled_at, status")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .in("status", ["unscheduled", "scheduled", "in_progress", "paused"])
          .in("installer_user_id", ids)
          .order("id")
          .range(from, to),
      { label: "equipo.inst_pendientes" },
    ),
    fetchAllRows<{
      id: string;
      technician_user_id: string;
      reference_code: string | null;
      scheduled_at: string | null;
    }>(
      (from, to) =>
        admin
          .from("maintenance_jobs")
          .select("id, technician_user_id, reference_code, scheduled_at")
          .eq("company_id", companyId)
          .eq("status", "scheduled")
          .in("technician_user_id", ids)
          .lt("scheduled_at", en7dias)
          .order("id")
          .range(from, to),
      { label: "equipo.mant_pendientes" },
    ),
    fetchAllRows<{
      id: string;
      assigned_user_id: string;
      reference_code: string | null;
      title: string | null;
      deadline_at: string | null;
    }>(
      (from, to) =>
        admin
          .from("incidents")
          .select("id, assigned_user_id, reference_code, title, deadline_at")
          .eq("company_id", companyId)
          .in("status", ["open", "assigned", "in_progress", "waiting_parts", "waiting_customer"])
          .in("assigned_user_id", ids)
          .order("id")
          .range(from, to),
      { label: "equipo.averias_abiertas" },
    ),
  ]);

  // 3) Comercial de cada prueba: dueño del lead → dueño del cliente → quien la creó
  //    (mismo criterio que la RLS y el aviso de prueba instalada).
  const todasPruebas = [...pruebas, ...pruebasCaducan];
  const leadIds = Array.from(new Set(todasPruebas.map((t) => t.lead_id).filter(Boolean))) as string[];
  const clienteIds = Array.from(
    new Set(todasPruebas.map((t) => t.customer_id).filter(Boolean)),
  ) as string[];
  const duenoLead = new Map<string, string | null>();
  const duenoCliente = new Map<string, { dueno: string | null; nombre: string | null }>();
  const nombreLead = new Map<string, string | null>();
  for (const trozo of trocear(leadIds)) {
    const { data, error } = await admin
      .from("leads")
      .select("id, assigned_user_id, legal_name, trade_name, first_name, last_name")
      .eq("company_id", companyId)
      .in("id", trozo);
    // Sin esto, las pruebas se atribuirían en silencio a quien las creó.
    if (error) throw new Error(`No se pudieron leer los leads: ${error.message}`);
    for (const l of (data ?? []) as Array<{
      id: string;
      assigned_user_id: string | null;
      legal_name: string | null;
      trade_name: string | null;
      first_name: string | null;
      last_name: string | null;
    }>) {
      duenoLead.set(l.id, l.assigned_user_id);
      nombreLead.set(l.id, nombreParte(l));
    }
  }
  for (const trozo of trocear(clienteIds)) {
    const { data, error } = await admin
      .from("customers")
      .select("id, assigned_user_id, legal_name, trade_name, first_name, last_name")
      .eq("company_id", companyId)
      .in("id", trozo);
    if (error) throw new Error(`No se pudieron leer los clientes: ${error.message}`);
    for (const c of (data ?? []) as Array<{
      id: string;
      assigned_user_id: string | null;
      legal_name: string | null;
      trade_name: string | null;
      first_name: string | null;
      last_name: string | null;
    }>) {
      duenoCliente.set(c.id, { dueno: c.assigned_user_id, nombre: nombreParte(c) });
    }
  }
  const comercialDe = (t: { lead_id: string | null; customer_id: string | null; created_by: string | null }) =>
    (t.lead_id ? duenoLead.get(t.lead_id) : null) ||
    (t.customer_id ? duenoCliente.get(t.customer_id)?.dueno : null) ||
    t.created_by ||
    null;
  const nombreDePrueba = (t: { lead_id: string | null; customer_id: string | null }) =>
    (t.customer_id ? duenoCliente.get(t.customer_id)?.nombre : null) ||
    (t.lead_id ? nombreLead.get(t.lead_id) : null) ||
    null;

  // 4) Cifras mensuales.
  for (const l of leadsAsignados) sumar(l.assigned_user_id, l.assigned_at ?? l.created_at, "leads");
  for (const t of pruebas) {
    const c = comercialDe(t);
    if (t.installed_at && t.installed_at >= desde && t.installed_at < hasta) sumar(c, t.installed_at, "pruebas");
    if (t.status === "removed" && t.removed_at && t.removed_at >= desde && t.removed_at < hasta) {
      sumar(c, t.removed_at, "retiradas");
    }
  }
  // sales_records lleva UNA fila por línea de contrato: una venta = un contrato
  // distinto (el importe sí se suma línea a línea).
  const contratosContados = new Set<string>();
  for (const v of ventas) {
    const k = claveMes(v.period_year, v.period_month);
    const fila = porMes.get(v.sales_user_id)?.[k];
    if (fila) {
      const clave = v.contract_id ? `${v.sales_user_id}|${k}|${v.contract_id}` : null;
      if (!clave || !contratosContados.has(clave)) {
        fila.ventas += 1;
        if (clave) contratosContados.add(clave);
      }
      fila.ventas_cents += v.total_cents ?? 0;
    }
  }
  for (const i of instalaciones) sumar(i.installer_user_id, i.completed_at, "instalaciones");
  for (const m of mantenimientos) sumar(m.technician_user_id, m.completed_at, "mantenimientos");
  for (const a of averias) {
    const quien = a.assigned_user_id && idSet.has(a.assigned_user_id) ? a.assigned_user_id : a.resolved_by;
    sumar(quien, a.resolved_at, "averias");
  }

  // 5) Pendientes por persona.
  const pendientes = new Map<string, PendienteEquipo[]>();
  const anadir = (userId: string | null | undefined, p: PendienteEquipo) => {
    if (!userId || !idSet.has(userId)) return;
    const l = pendientes.get(userId) ?? [];
    l.push(p);
    pendientes.set(userId, l);
  };
  for (const c of citas) {
    anadir(c.assigned_user_id, {
      tipo: "cita",
      texto: c.title || "Cita de agenda",
      fecha: c.starts_at,
      href: `/agenda?view=list&user=${c.assigned_user_id}`,
      vencido: c.starts_at < ahoraIso,
    });
  }
  const leadsAbiertosPorUsuario = new Map<string, number>();
  for (const l of leadsAbiertos) {
    leadsAbiertosPorUsuario.set(l.assigned_user_id, (leadsAbiertosPorUsuario.get(l.assigned_user_id) ?? 0) + 1);
    if (l.status === "new") {
      anadir(l.assigned_user_id, {
        tipo: "lead",
        texto: `Lead sin contactar · ${nombreParte(l) ?? "sin nombre"}`,
        fecha: l.created_at,
        href: `/leads/${l.id}`,
        vencido: false,
      });
    }
  }
  for (const t of pruebasCaducan) {
    anadir(comercialDe(t), {
      tipo: "prueba",
      texto: `Prueba que termina · ${nombreDePrueba(t) ?? t.reference_code ?? "prueba"}`,
      fecha: t.expires_at,
      href: `/pruebas-gratuitas/${t.id}`,
      vencido: !!t.expires_at && t.expires_at < ahoraIso,
    });
  }
  for (const i of instPendientes) {
    anadir(i.installer_user_id, {
      tipo: "instalacion",
      texto: `Instalación ${i.reference_code ?? ""}${i.status === "unscheduled" ? " · sin fecha" : ""}`.trim(),
      fecha: i.scheduled_at,
      href: `/instalaciones/${i.id}`,
      vencido: !!i.scheduled_at && i.scheduled_at < ahoraIso,
    });
  }
  for (const m of mantPendientes) {
    anadir(m.technician_user_id, {
      tipo: "mantenimiento",
      texto: `Mantenimiento ${m.reference_code ?? ""}`.trim(),
      fecha: m.scheduled_at,
      href: `/mantenimientos/${m.id}`,
      vencido: !!m.scheduled_at && m.scheduled_at < ahoraIso,
    });
  }
  for (const a of averiasAbiertas) {
    anadir(a.assigned_user_id, {
      tipo: "averia",
      texto: `Avería ${a.reference_code ?? ""}${a.title ? ` · ${a.title}` : ""}`.trim(),
      fecha: a.deadline_at,
      href: `/incidencias/${a.id}`,
      vencido: !!a.deadline_at && a.deadline_at < ahoraIso,
    });
  }

  // 6) Montaje, ordenado por nombre.
  const personas: PersonaEquipo[] = ids.map((id) => {
    const perfil = perfilMap.get(id);
    const lista = pendientes.get(id) ?? [];
    // Vencidos primero; después por fecha (sin fecha al final).
    lista.sort((a, b) => {
      if (a.vencido !== b.vencido) return a.vencido ? -1 : 1;
      return (a.fecha ?? "9999").localeCompare(b.fecha ?? "9999");
    });
    return {
      userId: id,
      nombre: perfil?.display_name || perfil?.full_name || "Sin nombre",
      avatarUrl: perfil?.avatar_url ?? null,
      perfiles: Array.from(perfilesPorUsuario.get(id) ?? []).sort(),
      porMes: porMes.get(id) ?? {},
      leadsAbiertos: leadsAbiertosPorUsuario.get(id) ?? 0,
      pendientes: lista.length,
      listaPendientes: id === detalleUserId ? lista : [],
    };
  });
  personas.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  return { mes, mesAnterior: sumarMeses(mes, -1), meses, personas };
}

// ------------------------------------------------- Oficina y administración

export interface ResumenOficina {
  /** Ventas (contratos distintos) e importe del mes marcadas como Oficina. */
  oficina: { ventas: number; cents: number };
  /** Ventas del mes de admins que no son comerciales. */
  admins: { ventas: number; cents: number };
  /** Contratos con venta registrada y sin vendedor (de cualquier mes). */
  sinVendedor: Array<{ contractId: string; referencia: string | null }>;
}

/**
 * Toda venta tiene vendedor (Mario 2026-11-30): comercial, admin u Oficina.
 * Las de comerciales ya salen en sus tarjetas; aquí se resumen las de Oficina
 * y las de admins, y se avisa de las que no tienen vendedor.
 * Solo superadmin y company_admin [decide]: son cifras de toda la empresa.
 */
export async function leerResumenOficina(
  session: SessionClaims,
  mes: string,
): Promise<ResumenOficina | null> {
  const companyId = session.company_id;
  if (!companyId) return null;
  if (!session.is_superadmin && !session.roles.includes("company_admin")) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  // Admins que NO son comerciales (los comerciales ya tienen su tarjeta).
  const { data: rolesData, error: rolesErr } = await admin
    .from("user_roles")
    .select("user_id, role_key")
    .eq("company_id", companyId)
    .in("role_key", ["company_admin", "sales_rep"])
    .is("revoked_at", null);
  if (rolesErr) throw new Error(`No se pudo leer el equipo: ${rolesErr.message}`);
  const admins = new Set<string>();
  const comerciales = new Set<string>();
  for (const r of (rolesData ?? []) as Array<{ user_id: string; role_key: string }>) {
    (r.role_key === "sales_rep" ? comerciales : admins).add(r.user_id);
  }
  for (const c of comerciales) admins.delete(c);

  type Fila = {
    contract_id: string | null;
    sales_user_id: string | null;
    total_cents: number | null;
    period_year: number;
    period_month: number;
    venta_oficina?: boolean | null;
  };
  const { anio, mes: m } = partirMes(mes);
  // Solo las ventas del mes pedido (antes se leía todo el histórico en cada visita).
  const leer = (cols: string) =>
    fetchAllRows<Fila>(
      (from, to) =>
        admin
          .from("sales_records")
          .select(cols)
          .eq("company_id", companyId)
          .eq("period_year", anio)
          .eq("period_month", m)
          .order("id")
          .range(from, to),
      { label: "equipo.oficina" },
    );
  // Tolerante a que la migración de venta_oficina aún no esté aplicada:
  // se prueba la columna antes (fetchAllRows no lanza, corta en silencio).
  const { error: colErr } = await admin
    .from("sales_records")
    .select("venta_oficina", { head: true, count: "exact" })
    .eq("company_id", companyId)
    .limit(1);
  const base = "contract_id, sales_user_id, total_cents, period_year, period_month";
  const filas = await leer(colErr ? base : `${base}, venta_oficina`);

  // Ventas sin vendedor: de cualquier mes, pero solo las que lo son.
  const sinVendedorFilas = await fetchAllRows<{ id: string; contract_id: string | null }>(
    (from, to) => {
      let q = admin
        .from("sales_records")
        .select("id, contract_id")
        .eq("company_id", companyId)
        .is("sales_user_id", null);
      if (!colErr) q = q.eq("venta_oficina", false);
      return q.order("id").range(from, to);
    },
    { label: "equipo.sin_vendedor" },
  );

  const res: ResumenOficina = {
    oficina: { ventas: 0, cents: 0 },
    admins: { ventas: 0, cents: 0 },
    sinVendedor: [],
  };
  const contados = new Set<string>();
  const sinVendedorIds = new Set<string>();
  for (const f of sinVendedorFilas) if (f.contract_id) sinVendedorIds.add(f.contract_id);
  for (const f of filas) {
    const esOficina = f.venta_oficina === true;
    if (!f.sales_user_id && !esOficina) continue;
    const grupo = esOficina ? res.oficina : f.sales_user_id && admins.has(f.sales_user_id) ? res.admins : null;
    if (!grupo) continue;
    grupo.cents += f.total_cents ?? 0;
    // sales_records lleva una fila por línea: una venta = un contrato distinto.
    const clave = f.contract_id ? `${esOficina ? "o" : "a"}|${f.contract_id}` : null;
    if (!clave || !contados.has(clave)) {
      grupo.ventas += 1;
      if (clave) contados.add(clave);
    }
  }

  if (sinVendedorIds.size > 0) {
    const ids = Array.from(sinVendedorIds).slice(0, 50);
    const { data: contratos, error: contratosErr } = await admin
      .from("contracts")
      .select("id, reference_code, deleted_at")
      .eq("company_id", companyId)
      .in("id", ids);
    if (contratosErr) throw new Error(`No se pudieron leer los contratos: ${contratosErr.message}`);
    res.sinVendedor = ((contratos ?? []) as Array<{ id: string; reference_code: string | null; deleted_at: string | null }>)
      .filter((c) => !c.deleted_at)
      .map((c) => ({ contractId: c.id, referencia: c.reference_code }));
  }
  return res;
}
