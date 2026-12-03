import "server-only";

import { createAdminClient } from "@/shared/lib/supabase/admin";
import { cargarMantVisita } from "@/modules/mant-incluido/datos";
import { ETIQUETA_TARIFA, eur, type Tarifa } from "@/modules/mant-incluido/logica";
import type { AcuseParte } from "./acuse-servidor";
import { siguienteTrabajo } from "./acuse-servidor";
import type { DatosMant } from "./datos-mant-servidor";

/**
 * Acuse del mantenimiento (fase 10, Regla del Acuse), leído del servidor
 * DESPUÉS de cerrar: qué quedó hecho, el cobro, la próxima visita de esa
 * máquina y el siguiente trabajo. Cada bloque es tolerante a fallos: si una
 * lectura falla, ese bloque dice que no se ha podido leer (null).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type TextoTono = { texto: string; tono: "bien" | "aviso" | "neutro" };

export type AcuseMant = {
  id: string;
  cliente: string;
  tipoTexto: string;
  equipo: string | null;
  /** null = no se pudo leer. */
  hecho: {
    alcance: string | null;
    duracionMin: number | null;
    notas: string | null;
  } | null;
  recambios: Array<{ nombre: string; cantidad: number }> | null;
  cobro: TextoTono | null;
  /** «ninguna» = la máquina no tiene otra visita; null = no se pudo leer. */
  proxima: { fecha: string | null; porConfirmar: boolean } | "ninguna" | "sin_maquina" | null;
  siguiente: AcuseParte["siguiente"];
};

const METODO: Record<string, string> = { cash: "en efectivo", card: "con tarjeta" };

export async function leerAcuseMant(datos: DatosMant): Promise<AcuseMant | null> {
  if (datos.status !== "completed") return null;
  const admin = createAdminClient() as Admin;
  const companyId = datos.companyId;

  let fila: {
    customer_equipment_id: string | null;
    duration_seconds: number | null;
    notes: string | null;
    is_charged: boolean;
    charge_cents: number | null;
  } | null = null;
  try {
    const { data, error } = await admin
      .from("maintenance_jobs")
      .select("customer_equipment_id, duration_seconds, notes, is_charged, charge_cents")
      .eq("company_id", companyId)
      .eq("id", datos.id)
      .maybeSingle();
    if (!error) fila = data ?? null;
  } catch {
    fila = null;
  }

  const visita = await cargarMantVisita(companyId, datos.id).catch(() => null);

  let alcance: Tarifa | null = visita?.alcance ?? null;
  if (!visita) {
    try {
      const { data } = await admin
        .from("maintenance_jobs")
        .select("alcance")
        .eq("company_id", companyId)
        .eq("id", datos.id)
        .maybeSingle();
      const a = (data as { alcance?: string | null } | null)?.alcance;
      alcance = a === "solo_filtros" || a === "filtros_membrana" ? a : null;
    } catch {
      /* columna aún no disponible */
    }
  }

  const hecho: AcuseMant["hecho"] = fila
    ? {
        alcance: alcance ? ETIQUETA_TARIFA[alcance] : null,
        duracionMin: fila.duration_seconds ? Math.round(fila.duration_seconds / 60) : null,
        notas: fila.notes?.trim() || null,
      }
    : null;

  // --- Recambios ----------------------------------------------------------------
  let recambios: AcuseMant["recambios"] = null;
  try {
    const { data, error } = await admin
      .from("maintenance_items_replaced")
      .select("product_id, quantity")
      .eq("company_id", companyId)
      .eq("maintenance_job_id", datos.id);
    if (!error) {
      const filas = (data ?? []) as Array<{ product_id: string; quantity: number }>;
      const ids = Array.from(new Set(filas.map((f) => f.product_id).filter(Boolean)));
      const nombres = new Map<string, string>();
      if (ids.length > 0) {
        // Pueden ser del catálogo maestro: sin filtro de empresa (los ids ya
        // vienen de filas de la empresa).
        const { data: ps } = await admin.from("products").select("id, name").in("id", ids);
        for (const p of (ps ?? []) as Array<{ id: string; name: string }>) nombres.set(p.id, p.name);
      }
      recambios = filas.map((f) => ({ nombre: nombres.get(f.product_id) ?? "Recambio", cantidad: Number(f.quantity) || 0 }));
    }
  } catch {
    recambios = null;
  }

  // --- Cobro ----------------------------------------------------------------------
  let cobro: TextoTono | null = null;
  if (visita) {
    if (visita.decisionCobro === "garantia") {
      cobro = { texto: "Garantía: no se cobra al cliente.", tono: "neutro" };
    } else if (visita.pagoEfectivo === "cobrado_tecnico") {
      const cents = visita.cobrado?.cents ?? null;
      const metodo = visita.cobrado?.metodo ? METODO[visita.cobrado.metodo] ?? "" : "";
      cobro = {
        texto: `Cobrado${cents != null ? ` ${eur(cents)}` : ""}${metodo ? ` ${metodo}` : ""}.`,
        tono: "bien",
      };
    } else if (visita.pagoEfectivo === "no_cobrado") {
      cobro = {
        texto: `Sin cobrar${visita.noCobradoMotivo ? `: ${visita.noCobradoMotivo}` : ""}. Se avisa a la oficina para que lo cobre.`,
        tono: "aviso",
      };
    } else if (visita.pagoEfectivo === "pagado_oficina") {
      cobro = { texto: "Pagada en la oficina.", tono: "bien" };
    } else if (visita.pagoEfectivo === "pendiente") {
      cobro = { texto: "Queda pendiente de cobro. Avisa a la oficina.", tono: "aviso" };
    } else {
      cobro = { texto: "Incluida: no se cobra.", tono: "neutro" };
    }
  } else if (fila) {
    cobro = fila.is_charged
      ? { texto: `Cargo: ${eur(fila.charge_cents ?? 0)}.`, tono: "neutro" }
      : { texto: "Incluido en el contrato.", tono: "neutro" };
  }

  // --- Próxima visita de esa máquina ------------------------------------------------
  let proxima: AcuseMant["proxima"] = null;
  const eqId = fila?.customer_equipment_id ?? null;
  if (fila && !eqId) {
    proxima = "sin_maquina";
  } else if (eqId) {
    try {
      const { data, error } = await admin
        .from("maintenance_jobs")
        .select("id, status, scheduled_at")
        .eq("company_id", companyId)
        .eq("customer_equipment_id", eqId)
        .neq("id", datos.id)
        .in("status", ["preprogrammed", "needs_callback", "scheduled"])
        .order("scheduled_at", { ascending: true, nullsFirst: false })
        .limit(1);
      if (!error) {
        const p = ((data ?? []) as Array<{ status: string; scheduled_at: string | null }>)[0];
        proxima = p ? { fecha: p.scheduled_at, porConfirmar: p.status !== "scheduled" } : "ninguna";
      }
    } catch {
      proxima = null;
    }
  }

  return {
    id: datos.id,
    cliente: datos.cliente.nombre,
    tipoTexto: datos.tipoTexto,
    equipo: datos.equipo.nombre,
    hecho,
    recambios,
    cobro,
    proxima,
    siguiente: await siguienteTrabajo(datos.id, "maintenance"),
  };
}
