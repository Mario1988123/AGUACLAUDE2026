"use server";

/**
 * Puntos a mano ligados a un cliente (Mario 2026-12-10).
 *
 * Caso: la oficina (Lara) convierte el lead de un comercial y da de alta los
 * equipos con «Añadir equipo», sin contrato. Sin contrato no hay venta ni
 * puntos, y al comercial no le cuenta (Stephan Johnsen, de Fernando Carou).
 * Mario decidió que la oficina asigne los puntos a mano al dar de alta la
 * venta o el alquiler, y que pueda descontarlos si hace falta.
 *
 * Cada ajuste es un asiento en points_ledger con reason «manual_adjustment»,
 * subject_type «customer» y quién lo hizo en awarded_by. Cuenta en el ranking,
 * el desglose y los ciclos de comisiones como cualquier otro asiento.
 * No pasa por award_points_once: aquí se pueden hacer varios ajustes al mismo
 * cliente (sumar y luego descontar) y cada uno es una decisión explícita.
 */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/shared/lib/supabase/admin";
import { requireSession } from "@/shared/lib/auth/session";
import { toActionError } from "@/shared/lib/actions/safe-error";
import { mesMadrid } from "@/modules/scheduling/fechas-madrid";
import { getPointsSettings } from "./award";
import { esGestorComisiones } from "./visibilidad";

// Sin export: un fichero "use server" solo puede exportar funciones async.
const MOTIVO_PUNTOS_MANUAL = "manual_adjustment";
/** Tope de cordura por ajuste: evita un 5000 tecleado por un 50. */
const MAX_PUNTOS_AJUSTE = 2000;

export interface AjustePuntosCliente {
  id: string;
  fecha: string;
  usuario: string;
  puntos: number;
  motivo: string;
  hecho_por: string | null;
}

export interface DatosPuntosCliente {
  dueno_id: string | null;
  usuarios: Array<{ id: string; nombre: string }>;
  puntos_por_equipo: number;
  historial: AjustePuntosCliente[];
}

async function sesionGestor() {
  const session = await requireSession();
  if (!session.company_id) throw new Error("Sin empresa");
  if (!esGestorComisiones(session)) {
    throw new Error("Solo un administrador o el director comercial puede ajustar puntos");
  }
  return session as typeof session & { company_id: string };
}

function nombreCliente(c: {
  legal_name: string | null;
  trade_name: string | null;
  first_name: string | null;
  last_name: string | null;
}): string {
  return (
    c.trade_name?.trim() ||
    c.legal_name?.trim() ||
    [c.first_name, c.last_name].filter(Boolean).join(" ").trim() ||
    "Cliente"
  );
}

export async function datosPuntosClienteSafeAction(
  customerId: string,
): Promise<{ ok: true; data: DatosPuntosCliente } | { ok: false; error: string }> {
  try {
    const session = await sesionGestor();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    const { data: cliente, error: errCli } = await admin
      .from("customers")
      .select("id, assigned_user_id")
      .eq("id", customerId)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (errCli) throw new Error(`No se pudo leer el cliente: ${errCli.message}`);
    if (!cliente) throw new Error("Cliente no encontrado");

    const { data: perfiles, error: errUsu } = await admin
      .from("user_profiles")
      .select("user_id, full_name, status")
      .eq("company_id", session.company_id)
      .eq("status", "active")
      .order("full_name");
    if (errUsu) throw new Error(`No se pudo leer el equipo: ${errUsu.message}`);
    const usuarios = ((perfiles ?? []) as Array<{ user_id: string; full_name: string | null }>).map(
      (p) => ({ id: p.user_id, nombre: p.full_name?.trim() || "Sin nombre" }),
    );

    const { data: asientos, error: errAs } = await admin
      .from("points_ledger")
      .select("id, awarded_at, user_id, points, metadata, awarded_by")
      .eq("company_id", session.company_id)
      .eq("reason", MOTIVO_PUNTOS_MANUAL)
      .eq("subject_type", "customer")
      .eq("subject_id", customerId)
      .order("awarded_at", { ascending: false });
    if (errAs) throw new Error(`No se pudieron leer los ajustes: ${errAs.message}`);

    type Asiento = {
      id: string;
      awarded_at: string;
      user_id: string;
      points: number;
      metadata: Record<string, unknown> | null;
      awarded_by: string | null;
    };
    const filas = (asientos ?? []) as Asiento[];
    // Nombres de quien recibe y de quien ajustó (puede haberse dado de baja).
    const nombres = new Map(usuarios.map((u) => [u.id, u.nombre]));
    const faltan = Array.from(
      new Set(
        filas.flatMap((f) => [f.user_id, f.awarded_by]).filter((x): x is string => !!x && !nombres.has(x)),
      ),
    );
    if (faltan.length > 0) {
      const { data: otros } = await admin
        .from("user_profiles")
        .select("user_id, full_name")
        .in("user_id", faltan);
      for (const o of (otros ?? []) as Array<{ user_id: string; full_name: string | null }>) {
        nombres.set(o.user_id, o.full_name?.trim() || "Sin nombre");
      }
    }

    const settings = await getPointsSettings(session.company_id);
    const duenoId = (cliente as { assigned_user_id: string | null }).assigned_user_id;

    return {
      ok: true,
      data: {
        dueno_id: duenoId && nombres.has(duenoId) ? duenoId : null,
        usuarios,
        puntos_por_equipo: settings.points_per_equipment_sold,
        historial: filas.map((f) => ({
          id: f.id,
          fecha: f.awarded_at,
          usuario: nombres.get(f.user_id) ?? "Usuario borrado",
          puntos: f.points,
          motivo: typeof f.metadata?.motivo === "string" ? f.metadata.motivo : "",
          hecho_por: f.awarded_by ? nombres.get(f.awarded_by) ?? null : null,
        })),
      },
    };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}

export async function asignarPuntosClienteSafeAction(input: {
  customer_id: string;
  user_id: string;
  puntos: number;
  motivo: string;
  /** Desde dónde se hizo: la ficha o el aviso tras «Añadir equipo». */
  origen?: "ficha" | "alta_equipo";
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const session = await sesionGestor();
    const puntos = Math.round(Number(input.puntos));
    if (!Number.isFinite(puntos) || puntos === 0) {
      throw new Error("Indica los puntos (en negativo para descontar)");
    }
    if (Math.abs(puntos) > MAX_PUNTOS_AJUSTE) {
      throw new Error(`Como máximo ${MAX_PUNTOS_AJUSTE} puntos por ajuste`);
    }
    const motivo = (input.motivo ?? "").trim();
    if (motivo.length < 3) throw new Error("Escribe el motivo del ajuste");
    if (motivo.length > 300) throw new Error("El motivo es demasiado largo (máx. 300)");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = createAdminClient() as any;

    const { data: cliente, error: errCli } = await admin
      .from("customers")
      .select("id, legal_name, trade_name, first_name, last_name")
      .eq("id", input.customer_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (errCli) throw new Error(`No se pudo leer el cliente: ${errCli.message}`);
    if (!cliente) throw new Error("Cliente no encontrado");

    // El destinatario tiene que ser de la empresa y estar activo.
    const { data: destinatario, error: errDest } = await admin
      .from("user_profiles")
      .select("user_id, status")
      .eq("user_id", input.user_id)
      .eq("company_id", session.company_id)
      .maybeSingle();
    if (errDest) throw new Error(`No se pudo leer el usuario: ${errDest.message}`);
    if (!destinatario) throw new Error("Ese usuario no es de tu empresa");
    if ((destinatario as { status: string | null }).status !== "active") {
      throw new Error("Ese usuario no está activo");
    }

    const ahora = new Date();
    const { anio, mes } = mesMadrid(ahora);
    const { error: errIns } = await admin.from("points_ledger").insert({
      company_id: session.company_id,
      user_id: input.user_id,
      points: puntos,
      reason: MOTIVO_PUNTOS_MANUAL,
      subject_type: "customer",
      subject_id: input.customer_id,
      metadata: {
        motivo,
        cliente: nombreCliente(cliente),
        origen: input.origen === "alta_equipo" ? "alta_equipo" : "ficha",
      },
      period_year: anio,
      period_month: mes,
      awarded_at: ahora.toISOString(),
      awarded_by: session.user_id,
    });
    if (errIns) throw new Error(`No se pudieron guardar los puntos: ${errIns.message}`);

    // Igual que awardPoints: sumar puede desbloquear un hito del mes.
    if (puntos > 0) {
      try {
        const { checkAndAwardMilestones } = await import("./milestones");
        await checkAndAwardMilestones(session.company_id, input.user_id);
      } catch {
        /* fail-soft: el ajuste ya está guardado */
      }
    }

    revalidatePath(`/clientes/${input.customer_id}`);
    revalidatePath("/puntos");
    revalidatePath("/comisiones");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: toActionError(e) };
  }
}
