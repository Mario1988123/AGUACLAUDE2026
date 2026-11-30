"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/shared/lib/supabase/server";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { esUuid, type OrigenPropio } from "./origen-valor";

type Resultado = { ok: true } | { ok: false; error: string };

/**
 * Orígenes propios de la empresa del usuario. Tolerante: si la tabla aún no
 * existe (migración sin aplicar) o falla la lectura, devuelve [] y el
 * selector enseña solo los del sistema.
 */
export async function listarOrigenesPropios(opciones?: {
  incluirInactivos?: boolean;
}): Promise<OrigenPropio[]> {
  try {
    const session = await requireSession();
    if (!session.company_id) return [];
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q: any = (supabase as any)
      .from("lead_origenes")
      .select("id, nombre, activo, orden")
      .eq("company_id", session.company_id)
      .order("orden")
      .order("nombre");
    if (!opciones?.incluirInactivos) q = q.eq("activo", true);
    const { data, error } = await q;
    if (error) {
      if (!/lead_origenes|does not exist|schema cache/i.test(error.message ?? "")) {
        console.error("[origenes] lectura:", error.message);
      }
      return [];
    }
    return (data ?? []) as OrigenPropio[];
  } catch (e) {
    console.error("[origenes] lectura:", e);
    return [];
  }
}

/** Mapa id → nombre de TODOS los orígenes propios (también desactivados). */
export async function mapaNombresOrigenes(): Promise<Record<string, string>> {
  const todos = await listarOrigenesPropios({ incluirInactivos: true });
  return Object.fromEntries(todos.map((o) => [o.id, o.nombre]));
}

async function exigirAdmin() {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  if (!session.is_superadmin && !session.roles.includes("company_admin")) {
    throw new Error("Solo el administrador puede gestionar los orígenes de lead");
  }
  return { session, companyId: session.company_id };
}

function limpiarNombre(nombre: unknown): string {
  const n = String(nombre ?? "").replace(/\s+/g, " ").trim();
  if (n.length < 1) throw new Error("Escribe un nombre");
  if (n.length > 60) throw new Error("El nombre no puede pasar de 60 caracteres");
  return n;
}

function mensajeDuplicado(e: { message?: string; code?: string } | null): string | null {
  if (!e) return null;
  if (e.code === "23505" || /uniq_lead_origenes|duplicate key/i.test(e.message ?? "")) {
    return "Ya existe un origen con ese nombre";
  }
  return null;
}

function revalidar() {
  revalidatePath("/configuracion/leads");
  revalidatePath("/leads");
}

export async function crearOrigenSafeAction(nombre: string): Promise<Resultado> {
  try {
    const { session, companyId } = await exigirAdmin();
    const limpio = limpiarNombre(nombre);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data: ultimo } = await admin
      .from("lead_origenes")
      .select("orden")
      .eq("company_id", companyId)
      .order("orden", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { error } = await admin.from("lead_origenes").insert({
      company_id: companyId,
      nombre: limpio,
      orden: ((ultimo?.orden as number | undefined) ?? -1) + 1,
      created_by: session.user_id,
    });
    const dup = mensajeDuplicado(error);
    if (dup) throw new Error(dup);
    if (error) throw new Error(error.message);
    revalidar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function renombrarOrigenSafeAction(id: string, nombre: string): Promise<Resultado> {
  try {
    const { companyId } = await exigirAdmin();
    if (!esUuid(id)) throw new Error("Origen no válido");
    const limpio = limpiarNombre(nombre);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data, error } = await admin
      .from("lead_origenes")
      .update({ nombre: limpio })
      .eq("id", id)
      // SEGURIDAD: admin client salta RLS → solo orígenes de tu empresa.
      .eq("company_id", companyId)
      .select("id");
    const dup = mensajeDuplicado(error);
    if (dup) throw new Error(dup);
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Origen no encontrado");
    revalidar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function activarOrigenSafeAction(id: string, activo: boolean): Promise<Resultado> {
  try {
    const { companyId } = await exigirAdmin();
    if (!esUuid(id)) throw new Error("Origen no válido");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data, error } = await admin
      .from("lead_origenes")
      .update({ activo: !!activo })
      .eq("id", id)
      .eq("company_id", companyId)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("Origen no encontrado");
    revalidar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

/** Sube o baja un origen una posición (intercambia el orden con el vecino). */
export async function moverOrigenSafeAction(
  id: string,
  direccion: "arriba" | "abajo",
): Promise<Resultado> {
  try {
    const { companyId } = await exigirAdmin();
    if (!esUuid(id)) throw new Error("Origen no válido");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;
    const { data, error } = await admin
      .from("lead_origenes")
      .select("id, orden, nombre")
      .eq("company_id", companyId)
      .order("orden")
      .order("nombre");
    if (error) throw new Error(error.message);
    const lista = (data ?? []) as Array<{ id: string; orden: number }>;
    const i = lista.findIndex((o) => o.id === id);
    if (i < 0) throw new Error("Origen no encontrado");
    const j = direccion === "arriba" ? i - 1 : i + 1;
    if (j < 0 || j >= lista.length) return { ok: true };
    // Renumera 0..n con el intercambio hecho: así no hay empates de orden.
    const nueva = [...lista];
    [nueva[i], nueva[j]] = [nueva[j]!, nueva[i]!];
    for (let k = 0; k < nueva.length; k++) {
      if (nueva[k]!.orden === k) continue;
      const r = await admin
        .from("lead_origenes")
        .update({ orden: k })
        .eq("id", nueva[k]!.id)
        .eq("company_id", companyId);
      if (r.error) throw new Error(r.error.message);
    }
    revalidar();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
