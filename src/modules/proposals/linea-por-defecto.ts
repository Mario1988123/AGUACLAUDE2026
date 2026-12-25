import type { ProductForProposal } from "@/modules/products/actions";
import { pickPrice } from "./pick-price";

/**
 * Línea nueva de propuesta con los valores por defecto del CRM. Lógica pura
 * sacada tal cual de `create-form.tsx` (formulario clásico) para que el
 * asistente AS use exactamente la misma regla (sección 8 del diseño: «La
 * misma regla, dos presentaciones»).
 */

export type PlanPropuesta = "cash" | "rental" | "renting";

export type DestinatarioPrecio = {
  party_kind?: "individual" | "company" | null;
  is_autonomo?: boolean | null;
} | null;

export interface LineaPorDefecto {
  product_id: string;
  quantity: number;
  /** Cuota o precio total (cash=total, rental/renting=mensual). Céntimos. */
  unit_price_cents: number;
  installation_included: boolean;
  installation_price_cents: number | null;
  maintenance_included: boolean;
  maintenance_until_date: string | null;
  /** Incluido sin fecha de fin (solo alquiler, 2026-12-18). En alquiler sale ya marcado (2026-12-25). */
  maintenance_indefinido?: boolean;
  maintenance_price_cents: number | null;
  maintenance_periodicity_months: number | null;
  deposit_cents: number | null;
  charge_first_payment_now: boolean;
}

/** El plan del producto que vale para el plan (y, en renting, la duración) de la propuesta. */
export function planCoincide(
  p: ProductForProposal["plans"][number],
  plan: PlanPropuesta,
  duration: number | null,
): boolean {
  if (p.plan_type !== plan) return false;
  if (plan === "renting" && duration) return p.duration_months === duration;
  return true;
}

/**
 * Para alquiler: el mantenimiento se incluye por defecto (cláusula
 * habitual del contrato). El comercial puede desmarcarlo si el cliente no
 * lo quiere. Para cash/renting queda opcional como antes.
 * Mario, 2026-12-25: en alquiler sale ya como «indefinido» (mientras dure).
 * La fecha se deja calculada por si se desmarca; el servidor la ignora si no.
 */
export function rentalDefaultMaintenance(plan: PlanPropuesta, duration: number | null) {
  if (plan !== "rental") return { included: false, untilDate: null as string | null, indefinido: false };
  const months = duration && duration > 0 ? duration : 12;
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return { included: true, untilDate: d.toISOString().slice(0, 10), indefinido: true };
}

export function emptyItem(
  productId: string,
  plan: PlanPropuesta,
  plans: ProductForProposal["plans"],
  duration: number | null,
  destinatario: DestinatarioPrecio,
): LineaPorDefecto {
  const planMatch = plans.find((p) => planCoincide(p, plan, duration));
  const maintDef = rentalDefaultMaintenance(plan, duration);
  if (!planMatch) {
    return {
      product_id: productId,
      quantity: 1,
      unit_price_cents: 0,
      installation_included: true,
      installation_price_cents: null,
      maintenance_included: maintDef.included,
      maintenance_until_date: maintDef.untilDate,
      maintenance_indefinido: maintDef.indefinido,
      maintenance_price_cents: null,
      maintenance_periodicity_months: 12,
      deposit_cents: null,
      charge_first_payment_now: false,
    };
  }
  // pickPrice elige individual vs business según destinatario.
  const picked = pickPrice(planMatch, destinatario);
  const cuota =
    plan === "cash" ? picked.total_cents : picked.monthly_cents ?? 0;
  return {
    product_id: productId,
    quantity: 1,
    unit_price_cents: cuota,
    installation_included: true,
    installation_price_cents: null,
    maintenance_included: maintDef.included,
    maintenance_until_date: maintDef.untilDate,
    maintenance_indefinido: maintDef.indefinido,
    maintenance_price_cents: null,
    maintenance_periodicity_months: 12,
    deposit_cents: null,
    charge_first_payment_now: false,
  };
}

/**
 * Cuota de renting de una línea al cambiar la duración: la del plan de esa
 * duración (cada producto puede tener tarifas distintas por duración). Si el
 * producto no tiene precio para la nueva duración, se mantiene la actual (no
 * se machaca un precio manual con 0).
 */
export function cuotaRentingParaDuracion(
  plans: ProductForProposal["plans"],
  newDuration: number,
  destinatario: DestinatarioPrecio,
  actual: number,
): number {
  const plan = plans.find(
    (pl) => pl.plan_type === "renting" && pl.duration_months === newDuration,
  );
  if (!plan) return actual;
  const picked = pickPrice(plan, destinatario);
  return picked.monthly_cents ?? actual;
}

/** Permanencia por defecto del alquiler cuando ninguna tarifa trae la suya. */
export const PERMANENCIA_ALQUILER_DEFECTO = 48;

/**
 * Permanencia que trae la tarifa de alquiler del producto
 * (`permanence_months` y, si no, `duration_months`). null si no trae.
 */
export function permanenciaDeAlquiler(plans: ProductForProposal["plans"]): number | null {
  const p = plans.find((pl) => pl.plan_type === "rental");
  const m = p ? (p.permanence_months ?? p.duration_months) : null;
  return m && m > 0 ? m : null;
}

/**
 * Duración del alquiler al poner el PRIMER equipo (Superauditoría 2026-12-03,
 * I5). [decide] Manda la tarifa del primer equipo: si la duración sigue en el
 * valor por defecto (48) o vacía, se cambia por la permanencia de su tarifa.
 * Si el comercial ya la había cambiado a mano, o la tarifa no trae
 * permanencia, se respeta la que hay (48 solo cuando nadie dice otra cosa).
 */
export function duracionAlquilerAlPrimerEquipo(
  actual: number | null,
  plans: ProductForProposal["plans"],
): number | null {
  if (actual != null && actual !== PERMANENCIA_ALQUILER_DEFECTO) return actual;
  return permanenciaDeAlquiler(plans) ?? actual ?? PERMANENCIA_ALQUILER_DEFECTO;
}
