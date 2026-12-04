import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { ACCIONES_SOLO_SUPERADMIN, esAccionSensible, type AccionSensible } from "./logica";

/**
 * Lectura del registro de acciones sensibles (G6, 2026-12-04). Con cliente
 * admin y filtro de empresa explícito: el admin de empresa ve solo la suya
 * (`companyId`), el superadmin puede ver todas (`companyId: null`). Quien llama
 * comprueba el rol antes.
 */

export const FILAS_POR_PAGINA = 50;

export interface FilaRegistroSensible {
  id: string;
  created_at: string;
  accion: string;
  detalle: Record<string, unknown>;
  ip: string | null;
  user_agent: string | null;
  usuario: string;
  empresa: string | null;
}

export interface FiltroRegistro {
  companyId: string | null;
  dias: number;
  accion?: string | null;
  pagina: number;
  /** true = sin las entradas de soporte «Entrar como» (admin de empresa). */
  ocultarSoporte?: boolean;
}

export function normalizarFiltro(sp: { dias?: string; accion?: string; page?: string }): {
  dias: number;
  accion: AccionSensible | null;
  pagina: number;
} {
  const dias = [7, 30, 90, 365].includes(Number(sp.dias)) ? Number(sp.dias) : 30;
  const accion = esAccionSensible(sp.accion) ? sp.accion : null;
  const pagina = Math.max(1, Math.min(500, Math.floor(Number(sp.page) || 1)));
  return { dias, accion, pagina };
}

export async function listarRegistroSensible(
  f: FiltroRegistro,
): Promise<{ filas: FilaRegistroSensible[]; total: number; disponible: boolean }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const desde = new Date(Date.now() - f.dias * 86_400_000).toISOString();
  const ini = (f.pagina - 1) * FILAS_POR_PAGINA;
  let q = admin
    .from("registro_acciones_sensibles")
    .select("id, company_id, user_id, accion, detalle, ip, user_agent, created_at", { count: "exact" })
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .range(ini, ini + FILAS_POR_PAGINA - 1);
  if (f.companyId) q = q.eq("company_id", f.companyId);
  if (f.accion) q = q.eq("accion", f.accion);
  if (f.ocultarSoporte) {
    // Mario 2026-12-04: «Entrar como» solo lo ve el superadmin.
    if (f.accion && (ACCIONES_SOLO_SUPERADMIN as readonly string[]).includes(f.accion)) {
      return { filas: [], total: 0, disponible: true };
    }
    for (const a of ACCIONES_SOLO_SUPERADMIN) q = q.neq("accion", a);
  }
  const { data, error, count } = await q;
  if (error) {
    // Migración 20261204090000 sin aplicar: la pantalla lo dice en vez de romper.
    console.error("[registro-sensible] lectura:", error.message);
    return { filas: [], total: 0, disponible: false };
  }
  type Fila = {
    id: string;
    company_id: string | null;
    user_id: string;
    accion: string;
    detalle: Record<string, unknown> | null;
    ip: string | null;
    user_agent: string | null;
    created_at: string;
  };
  const filas = (data ?? []) as Fila[];

  const idsUsuario = [...new Set(filas.map((r) => r.user_id))];
  const idsEmpresa = [...new Set(filas.map((r) => r.company_id).filter((v): v is string => !!v))];
  const [perfiles, superadmins, empresas] = await Promise.all([
    idsUsuario.length
      ? admin.from("user_profiles").select("user_id, full_name").in("user_id", idsUsuario)
      : { data: [] },
    idsUsuario.length
      ? admin.from("superadmins").select("user_id").in("user_id", idsUsuario)
      : { data: [] },
    !f.companyId && idsEmpresa.length
      ? admin.from("companies").select("id, name").in("id", idsEmpresa)
      : { data: [] },
  ]);
  const nombre = new Map<string, string>();
  for (const p of (perfiles.data ?? []) as Array<{ user_id: string; full_name: string | null }>) {
    if (p.full_name) nombre.set(p.user_id, p.full_name);
  }
  const esSuper = new Set(((superadmins.data ?? []) as Array<{ user_id: string }>).map((s) => s.user_id));
  const nombreEmpresa = new Map<string, string>();
  for (const c of (empresas.data ?? []) as Array<{ id: string; name: string }>) nombreEmpresa.set(c.id, c.name);

  return {
    disponible: true,
    total: count ?? filas.length,
    filas: filas.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      accion: r.accion,
      detalle: r.detalle ?? {},
      ip: r.ip,
      user_agent: r.user_agent,
      // El superadmin sale como «Soporte de la plataforma» para el admin de empresa.
      usuario: esSuper.has(r.user_id)
        ? f.companyId
          ? "Soporte de la plataforma"
          : `${nombre.get(r.user_id) ?? "Superadmin"} (superadmin)`
        : (nombre.get(r.user_id) ?? "Usuario eliminado"),
      empresa: r.company_id ? (nombreEmpresa.get(r.company_id) ?? null) : null,
    })),
  };
}
