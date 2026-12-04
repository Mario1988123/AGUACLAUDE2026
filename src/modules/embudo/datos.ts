import "server-only";

import type { SessionClaims } from "@/shared/lib/auth/session";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import { ORIGIN_LABEL } from "@/modules/leads/schemas";
import {
  calcularEmbudo,
  claveOrigen,
  limitesIso,
  type ContratoEmbudo,
  type LeadEmbudo,
  type Periodo,
  type PropuestaEmbudo,
  type PruebaEmbudo,
  type ResultadoEmbudo,
} from "./logica";

/**
 * Datos del embudo (E1, 2026-12-04). Consultas en servidor con cliente admin
 * y filtro de empresa EXPLÍCITO; el alcance lo decide `alcanceEmbudo`:
 *  · admin y superadmin → toda la empresa;
 *  · director comercial → SU EQUIPO (Mario 2026-12-04): él y los comerciales
 *    que dependen de él en `team_assignments` (Configuración → Usuarios →
 *    Equipos), igual que `resolveVisibleUserIds`;
 *  · comercial y teleoperador → solo sus leads (los que tiene asignados).
 * Todo paginado con fetchAllRows (PostgREST corta a 1.000 filas).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type AlcanceEmbudo =
  | { tipo: "empresa" }
  | { tipo: "equipo"; directorId: string }
  | { tipo: "propio"; userId: string }
  | null;

export function alcanceEmbudo(session: SessionClaims): AlcanceEmbudo {
  if (!session.company_id && !session.is_superadmin) return null;
  if (session.is_superadmin || session.roles.includes("company_admin")) {
    return { tipo: "empresa" };
  }
  if (session.roles.includes("commercial_director")) {
    return { tipo: "equipo", directorId: session.user_id };
  }
  if (session.roles.includes("sales_rep") || session.roles.includes("telemarketer")) {
    return { tipo: "propio", userId: session.user_id };
  }
  return null;
}

export interface DatosEmbudo {
  resultado: ResultadoEmbudo;
  nombreOrigen: Map<string, string>;
  nombreComercial: Map<string, string>;
}

const TROZO_IN = 150;

async function porTrozos<T>(ids: string[], leer: (trozo: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += TROZO_IN) out.push(...(await leer(ids.slice(i, i + TROZO_IN))));
  return out;
}

/** Director + los miembros vigentes de su equipo (team_assignments). */
async function idsDelEquipo(admin: Admin, companyId: string, directorId: string): Promise<string[]> {
  const { data, error } = await admin
    .from("team_assignments")
    .select("member_user_id")
    .eq("company_id", companyId)
    .eq("manager_user_id", directorId)
    .is("revoked_at", null);
  if (error) throw new Error(`team_assignments: ${error.message}`);
  const miembros = ((data ?? []) as Array<{ member_user_id: string }>).map((r) => r.member_user_id);
  return [...new Set([directorId, ...miembros])];
}

export async function leerEmbudo(companyId: string, alcance: Exclude<AlcanceEmbudo, null>, periodo: Periodo): Promise<DatosEmbudo> {
  const admin: Admin = createAdminClient();
  const { desdeIso, hastaIso } = limitesIso(periodo);
  const equipo = alcance.tipo === "equipo" ? await idsDelEquipo(admin, companyId, alcance.directorId) : null;

  type FilaLead = {
    id: string;
    origin: string | null;
    origen_id: string | null;
    assigned_user_id: string | null;
    converted_to_customer_id: string | null;
    converted_at: string | null;
    status: string | null;
  };
  const filasLead = await fetchAllRows<FilaLead>(
    (from, to) => {
      let q = admin
        .from("leads")
        .select("id, origin, origen_id, assigned_user_id, converted_to_customer_id, converted_at, status")
        .eq("company_id", companyId)
        .is("deleted_at", null)
        .gte("created_at", desdeIso)
        .lt("created_at", hastaIso);
      if (alcance.tipo === "propio") q = q.eq("assigned_user_id", alcance.userId);
      if (equipo) q = q.in("assigned_user_id", equipo);
      return q.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
    },
    { maxRows: 50_000, label: "embudo-leads" },
  );

  const leads: LeadEmbudo[] = filasLead.map((l) => ({
    id: l.id,
    origen: claveOrigen(l.origin, l.origen_id),
    comercial: l.assigned_user_id,
    clienteId: l.converted_to_customer_id,
    convertido: !!l.converted_at || l.status === "converted",
  }));
  const idsLead = leads.map((l) => l.id);
  const idsCliente = [...new Set(leads.map((l) => l.clienteId).filter((v): v is string => !!v))];

  // Pruebas y propuestas de esos leads o de sus clientes; contratos de esos clientes.
  const leerPorColumna = async <T,>(tabla: string, columnas: string, columna: string, ids: string[], extra?: (q: Admin) => Admin) =>
    porTrozos<T>(ids, async (trozo) => {
      let q = admin.from(tabla).select(columnas).eq("company_id", companyId).in(columna, trozo);
      if (extra) q = extra(q);
      const { data, error } = await q.limit(1000);
      if (error) throw new Error(`${tabla}: ${error.message}`);
      return (data ?? []) as T[];
    });

  type FilaPrueba = { id: string; lead_id: string | null; customer_id: string | null; status: string | null; decided_outcome: string | null };
  type FilaPropuesta = { id: string; lead_id: string | null; customer_id: string | null };
  type FilaContrato = { id: string; customer_id: string | null; status: string | null; signed_at: string | null };
  const sinBorrar = (q: Admin) => q.is("deleted_at", null);

  const [pruebasL, pruebasC, propuestasL, propuestasC, contratos] = await Promise.all([
    leerPorColumna<FilaPrueba>("free_trials", "id, lead_id, customer_id, status, decided_outcome", "lead_id", idsLead, sinBorrar),
    leerPorColumna<FilaPrueba>("free_trials", "id, lead_id, customer_id, status, decided_outcome", "customer_id", idsCliente, sinBorrar),
    leerPorColumna<FilaPropuesta>("proposals", "id, lead_id, customer_id", "lead_id", idsLead, sinBorrar),
    leerPorColumna<FilaPropuesta>("proposals", "id, lead_id, customer_id", "customer_id", idsCliente, sinBorrar),
    leerPorColumna<FilaContrato>("contracts", "id, customer_id, status, signed_at", "customer_id", idsCliente, sinBorrar),
  ]);

  const unicos = <T extends { id: string }>(xs: T[]) => [...new Map(xs.map((x) => [x.id, x])).values()];
  const pruebas: PruebaEmbudo[] = unicos([...pruebasL, ...pruebasC]).map((p) => ({
    lead_id: p.lead_id,
    customer_id: p.customer_id,
    // «Se la queda»: la prueba acaba aceptada (estado o decisión).
    aceptada: p.status === "accepted" || p.decided_outcome === "accepted",
  }));
  const propuestas: PropuestaEmbudo[] = unicos([...propuestasL, ...propuestasC]);
  const contratosE: ContratoEmbudo[] = contratos.map((c) => ({
    customer_id: c.customer_id,
    firmado: !!c.signed_at || c.status === "signed" || c.status === "active" || c.status === "completed",
  }));

  const resultado = calcularEmbudo(leads, pruebas, propuestas, contratosE);

  // Nombres: orígenes propios de la empresa y comerciales.
  const idsPropios = [...resultado.porOrigen.keys()].filter((k) => k.startsWith("propio:")).map((k) => k.slice(7));
  const idsComercial = [...resultado.porComercial.keys()].filter((k): k is string => !!k);
  const [propios, perfiles] = await Promise.all([
    idsPropios.length
      ? admin.from("lead_origenes").select("id, nombre").eq("company_id", companyId).in("id", idsPropios)
      : { data: [] },
    idsComercial.length
      ? admin.from("user_profiles").select("user_id, full_name").in("user_id", idsComercial)
      : { data: [] },
  ]);
  const nombreOrigen = new Map<string, string>();
  for (const k of resultado.porOrigen.keys()) {
    if (k.startsWith("std:")) {
      const o = k.slice(4) as keyof typeof ORIGIN_LABEL;
      nombreOrigen.set(k, ORIGIN_LABEL[o] ?? o);
    }
  }
  for (const o of (propios.data ?? []) as Array<{ id: string; nombre: string }>) nombreOrigen.set(`propio:${o.id}`, o.nombre);
  const nombreComercial = new Map<string, string>();
  for (const p of (perfiles.data ?? []) as Array<{ user_id: string; full_name: string | null }>) {
    nombreComercial.set(p.user_id, p.full_name ?? "Usuario");
  }
  return { resultado, nombreOrigen, nombreComercial };
}
