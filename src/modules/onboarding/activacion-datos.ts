import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { fetchAllRows } from "@/shared/lib/supabase/fetch-all";
import {
  CLAVE_ACTIVACION_OCULTA,
  ROLES_TECNICO_ACTIVACION,
  combinarFuentes,
  resumirActivacion,
  type FechasActivacion,
  type ResumenActivacion,
} from "./activacion-logica";

/**
 * Consultas de «Primeros pasos» (H4, 2026-12-04). Cliente admin SIEMPRE
 * filtrado por `company_id`. Cada paso es UNA consulta barata: la fila más
 * antigua (`order asc` + `limit 1`) de una sola columna, así sale a la vez si
 * está hecho y la fecha del primero, sin contar ni cargar tablas.
 *
 * Quien llama comprueba permisos: el admin de su propia empresa o el
 * superadmin para cualquiera.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

/** Roles que cuentan como «técnico» para el paso de los avisos. */
const ROLES_TECNICO = [...ROLES_TECNICO_ACTIVACION];

async function primeraFecha(
  admin: Admin,
  companyId: string,
  tabla: string,
  columna: string,
  filtro?: (q: Admin) => Admin,
): Promise<string | null | undefined> {
  try {
    let q = admin.from(tabla).select(columna).eq("company_id", companyId).not(columna, "is", null);
    if (filtro) q = filtro(q);
    const { data, error } = await q.order(columna, { ascending: true }).limit(1);
    if (error) {
      console.error(`[activacion] ${tabla}:`, error.message);
      return undefined;
    }
    const fila = ((data ?? []) as Array<Record<string, string | null>>)[0];
    return fila?.[columna] ?? null;
  } catch (e) {
    console.error(`[activacion] ${tabla}:`, e instanceof Error ? e.message : e);
    return undefined;
  }
}

async function primerTecnicoConAvisos(admin: Admin, companyId: string): Promise<string | null | undefined> {
  let tecnicos: string[];
  try {
    const filas = await fetchAllRows<{ user_id: string }>(
      (from, to) =>
        admin
          .from("user_roles")
          .select("id, user_id")
          .eq("company_id", companyId)
          .in("role_key", ROLES_TECNICO)
          .is("revoked_at", null)
          .order("id")
          .range(from, to),
      { label: "activacion-tecnicos" },
    );
    tecnicos = [...new Set(filas.map((f) => f.user_id))];
  } catch (e) {
    console.error("[activacion] user_roles:", e instanceof Error ? e.message : e);
    return undefined;
  }
  if (tecnicos.length === 0) return null;
  const [nativo, web] = await Promise.all([
    primeraFecha(admin, companyId, "push_device_tokens", "created_at", (q) => q.in("user_id", tecnicos)),
    primeraFecha(admin, companyId, "push_subscriptions", "created_at", (q) => q.in("user_id", tecnicos)),
  ]);
  return combinarFuentes(nativo, web);
}

/** Fechas crudas de cada paso para una empresa. */
export async function leerFechasActivacion(companyId: string, adminIn?: Admin): Promise<FechasActivacion> {
  const admin: Admin = adminIn ?? createAdminClient();
  const sinBorrar = (q: Admin) => q.is("deleted_at", null);
  const [lead, prueba, propuesta, contrato, instalacion, mantenimiento, cobro, tecnico] = await Promise.all([
    primeraFecha(admin, companyId, "leads", "created_at", sinBorrar),
    primeraFecha(admin, companyId, "free_trials", "created_at", sinBorrar),
    primeraFecha(admin, companyId, "proposals", "created_at", sinBorrar),
    primeraFecha(admin, companyId, "contracts", "signed_at", sinBorrar),
    primeraFecha(admin, companyId, "installations", "completed_at", sinBorrar),
    // «Desde el parte»: el técnico la empezó (started_at, botón de llegada) y la
    // cerró (completed_at). Un cierre hecho solo desde la oficina no lleva inicio.
    primeraFecha(admin, companyId, "maintenance_jobs", "completed_at", (q) =>
      q.eq("status", "completed").not("started_at", "is", null),
    ),
    primeraFecha(admin, companyId, "wallet_entries", "collected_at", (q) => q.neq("status", "cancelled")),
    primerTecnicoConAvisos(admin, companyId),
  ]);
  return {
    primer_lead: lead,
    primera_prueba: prueba,
    primera_propuesta: propuesta,
    primer_contrato: contrato,
    primera_instalacion: instalacion,
    primer_mantenimiento_parte: mantenimiento,
    primer_cobro: cobro,
    tecnico_con_avisos: tecnico,
  };
}

export async function leerActivacionEmpresa(companyId: string, adminIn?: Admin): Promise<ResumenActivacion> {
  return resumirActivacion(await leerFechasActivacion(companyId, adminIn));
}

/** ¿El admin ocultó ya la lista completa? */
export async function activacionOcultada(companyId: string, adminIn?: Admin): Promise<boolean> {
  const admin: Admin = adminIn ?? createAdminClient();
  try {
    const { data } = await admin
      .from("company_onboarding_steps")
      .select("completed_at")
      .eq("company_id", companyId)
      .eq("step_key", CLAVE_ACTIVACION_OCULTA)
      .maybeSingle();
    return !!(data as { completed_at: string | null } | null)?.completed_at;
  } catch {
    return false;
  }
}
