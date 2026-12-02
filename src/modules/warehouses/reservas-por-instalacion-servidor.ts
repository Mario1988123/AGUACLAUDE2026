import "server-only";

/**
 * Varias direcciones (bloque B, Mario 2026-12-02): cumplimiento de reservas
 * POR INSTALACIÓN en contratos «una instalación por dirección». La lógica
 * pura está en `reservas-por-instalacion.ts`.
 *
 * Solo actúa con contracts.reparto_instalacion = 'por_direccion'. Con
 * cualquier otro contrato devuelve false y el que llama hace lo de siempre
 * (cumplir TODAS las reservas activas del contrato al cerrar la instalación).
 */

import { leerRepartoDeContrato, instalacionesDelContrato } from "@/modules/contracts/instalaciones-por-direccion-servidor";
import { quedaOtraInstalacionAbierta } from "@/modules/contracts/instalaciones-por-direccion";
import { planCumplimientoReservas, type Instalado, type ReservaActiva } from "./reservas-por-instalacion";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

type FilaReserva = ReservaActiva & {
  warehouse_id: string;
  reserved_at: string | null;
  reserved_by: string | null;
};

/**
 * Cumple las reservas de lo instalado en ESTA instalación (por producto y
 * cantidad). Si además es la última instalación del contrato por cerrar,
 * cumple también las reservas que hayan quedado sueltas (p. ej. un equipo que
 * se cambió por otro), para que no se queden reteniendo stock para siempre,
 * igual que hoy al cerrar la única instalación.
 *
 * Devuelve true si se encargó (contrato «por dirección»); false = lo de
 * siempre. Fail-soft: los errores de escritura se registran y no se repiten
 * por el camino de siempre (no se cumple de más).
 */
export async function cumplirReservasDeInstalacion(
  admin: Db,
  opts: { companyId: string; contractId: string; installationId: string; instalado: Instalado[] },
): Promise<boolean> {
  const { companyId, contractId, installationId, instalado } = opts;
  if ((await leerRepartoDeContrato(admin, contractId).catch(() => null)) !== "por_direccion") return false;

  const ahora = new Date().toISOString();
  try {
    const { data, error } = await admin
      .from("stock_reservations")
      .select("id, product_id, quantity, warehouse_id, reserved_at, reserved_by")
      .eq("contract_id", contractId)
      .eq("company_id", companyId)
      .eq("status", "active")
      .order("reserved_at", { ascending: true });
    if (error) throw new Error(error.message);
    const reservas = (data ?? []) as FilaReserva[];
    const plan = planCumplimientoReservas(reservas, instalado);

    if (plan.cumplir.length > 0) {
      const { error: e1 } = await admin
        .from("stock_reservations")
        .update({ status: "fulfilled", fulfilled_at: ahora })
        .in("id", plan.cumplir)
        .eq("company_id", companyId)
        .eq("status", "active");
      if (e1) console.error("[reservas-por-instalacion] cumplir:", e1.message);
    }

    for (const p of plan.partir) {
      const r = reservas.find((x) => x.id === p.id);
      if (!r) continue;
      // Condicional sobre la cantidad leída: si otra llamada la tocó, no se parte dos veces.
      const { data: upd, error: e2 } = await admin
        .from("stock_reservations")
        .update({ quantity: p.quedan })
        .eq("id", p.id)
        .eq("company_id", companyId)
        .eq("status", "active")
        .eq("quantity", r.quantity)
        .select("id");
      if (e2 || ((upd ?? []) as unknown[]).length === 0) {
        if (e2) console.error("[reservas-por-instalacion] partir:", e2.message);
        continue;
      }
      const { error: e3 } = await admin.from("stock_reservations").insert({
        company_id: companyId,
        warehouse_id: r.warehouse_id,
        product_id: r.product_id,
        contract_id: contractId,
        quantity: p.cumplidas,
        status: "fulfilled",
        reserved_at: r.reserved_at ?? ahora,
        fulfilled_at: ahora,
        reserved_by: r.reserved_by,
        notes: `Parte cumplida al cerrar la instalación ${installationId}`,
      });
      if (e3) console.error("[reservas-por-instalacion] parte cumplida:", e3.message);
    }

    // ¿Era la última instalación del contrato por cerrar? Entonces, lo que
    // quede reservado ya no lo va a instalar nadie: se cumple, como hoy.
    const filas = await instalacionesDelContrato(admin, contractId);
    if (filas && !quedaOtraInstalacionAbierta(filas, installationId)) {
      const { error: e4 } = await admin
        .from("stock_reservations")
        .update({ status: "fulfilled", fulfilled_at: ahora })
        .eq("contract_id", contractId)
        .eq("company_id", companyId)
        .eq("status", "active");
      if (e4) console.error("[reservas-por-instalacion] resto:", e4.message);
    }
  } catch (e) {
    console.error("[reservas-por-instalacion]", e instanceof Error ? e.message : e);
  }
  return true;
}
