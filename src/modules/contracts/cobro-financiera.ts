/**
 * «Registrar cobro de la financiera» (Mario 2026-12-04). Lógica PURA, sin BD.
 *
 * En el renting con financiera la cuota la cobra la financiera al cliente y
 * la financiera paga a la empresa (normalmente de una vez). Se reutiliza lo
 * que ya existía en `contracts` (panel /wallet/financieras):
 *
 *  · payment_state: 'pending' → 'paid_financier' (o 'reserve_pending' si la
 *    financiera retiene una reserva que se libera después);
 *  · financier_paid_at / financier_paid_amount_cents: fecha e importe reales.
 *
 * No se crea un pago de contrato ni un apunte de cartera: el historial de
 * pagos lo pinta como una fila «Cobrado por financiera» (ya validada) a
 * partir de esos campos, así no hay dos sitios que puedan desincronizarse.
 */
import type { FilaHistorial } from "@/modules/invoices/cuotas-estado";

/** Máximo: 1.000.000 € (el mismo tope que el panel de financieras). */
export const MAX_COBRO_FINANCIERA_CENTS = 100_000_000;
/** Cuántos días atrás puede ir la fecha (2 años). */
export const DIAS_ATRAS_COBRO_FINANCIERA = 730;

export const ESTADOS_FINANCIERA_COBRADOS = ["paid_financier", "reserve_pending"] as const;

export const CONCEPTO_COBRO_FINANCIERA = "Cobro de la financiera";

export interface EntradaCobroFinanciera {
  importeCents: unknown;
  /** AAAA-MM-DD (día en Madrid). */
  fecha: unknown;
  reservaPendiente?: unknown;
}

export type CobroFinancieraValidado =
  | { ok: true; importeCents: number; fecha: string; reservaPendiente: boolean }
  | { ok: false; error: string };

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Valida el formulario. `hoy` = AAAA-MM-DD en Madrid. */
export function validarCobroFinanciera(e: EntradaCobroFinanciera, hoy: string): CobroFinancieraValidado {
  const importe = typeof e.importeCents === "number" ? e.importeCents : Number(e.importeCents);
  if (!Number.isInteger(importe) || importe <= 0) return { ok: false, error: "Indica un importe mayor que cero." };
  if (importe > MAX_COBRO_FINANCIERA_CENTS) return { ok: false, error: "El importe es demasiado alto (máximo 1.000.000 €)." };
  const fecha = typeof e.fecha === "string" ? e.fecha.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(`${fecha}T00:00:00Z`))) {
    return { ok: false, error: "Indica la fecha del cobro." };
  }
  if (new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) {
    return { ok: false, error: "La fecha del cobro no es válida." };
  }
  if (fecha > hoy) return { ok: false, error: "La fecha del cobro no puede ser futura." };
  if (diasEntre(fecha, hoy) > DIAS_ATRAS_COBRO_FINANCIERA) {
    return { ok: false, error: "La fecha del cobro es de hace más de dos años." };
  }
  return { ok: true, importeCents: importe, fecha, reservaPendiente: e.reservaPendiente === true };
}

export interface ContratoCobroFinanciera {
  plan_type: string | null;
  financier_id: string | null;
  signed_at: string | null;
  payment_state: string | null;
  financier_paid_at: string | null;
  financier_paid_amount_cents: number | null;
}

/**
 * Qué hacer con un cobro de la financiera:
 *  · «registrar»: el contrato está pendiente de cobro de la financiera;
 *  · «repetido»: ya está registrado ESE mismo cobro (mismo importe y día):
 *    segundo clic o segunda pestaña, no se hace nada;
 *  · error: no es un renting con financiera, no está firmado o ya hay otro
 *    cobro registrado.
 * `diaDe` convierte el instante guardado en AAAA-MM-DD de Madrid.
 */
export function decidirCobroFinanciera(
  c: ContratoCobroFinanciera,
  v: { importeCents: number; fecha: string },
  diaDe: (iso: string) => string,
): { accion: "registrar" | "repetido" } | { error: string } {
  if (c.plan_type !== "renting") return { error: "Solo los renting tienen cobro de la financiera." };
  if (!c.financier_id) return { error: "Asigna antes la financiera del contrato." };
  if (!c.signed_at) return { error: "El contrato aún no está firmado." };
  const estado = c.payment_state ?? "pending";
  if ((ESTADOS_FINANCIERA_COBRADOS as readonly string[]).includes(estado)) {
    if (
      c.financier_paid_amount_cents === v.importeCents &&
      c.financier_paid_at &&
      diaDe(c.financier_paid_at) === v.fecha
    ) {
      return { accion: "repetido" };
    }
    return { error: "El cobro de la financiera ya está registrado. Recarga la página." };
  }
  if (estado !== "pending") return { error: "Este contrato no está pendiente de cobro de la financiera." };
  return { accion: "registrar" };
}

/** Campos que se escriben en `contracts` (update condicionado a payment_state='pending'). */
export function camposCobroFinanciera(v: { importeCents: number; reservaPendiente: boolean }, cuando: string) {
  return {
    payment_state: v.reservaPendiente ? "reserve_pending" : "paid_financier",
    financier_paid_at: cuando,
    financier_paid_amount_cents: v.importeCents,
  };
}

/**
 * Fila del historial de pagos con lo que ha pagado la financiera (null si
 * aún no ha pagado). Cuenta como cobrado en los totales.
 */
export function filaCobroFinanciera(
  c: {
    id: string;
    payment_state: string | null;
    financier_paid_at: string | null;
    financier_paid_amount_cents: number | null;
  },
  extra: { financiera: string | null; quien: string | null },
): FilaHistorial | null {
  if (!(ESTADOS_FINANCIERA_COBRADOS as readonly string[]).includes(c.payment_state ?? "")) return null;
  if (!c.financier_paid_at || !c.financier_paid_amount_cents) return null;
  const reserva = c.payment_state === "reserve_pending";
  return {
    id: `financiera-${c.id}`,
    periodo: null,
    concepto: extra.financiera ? `${CONCEPTO_COBRO_FINANCIERA} (${extra.financiera})` : CONCEPTO_COBRO_FINANCIERA,
    importe_cents: c.financier_paid_amount_cents,
    estado: "financiera",
    fecha: c.financier_paid_at,
    quien: extra.quien,
    motivo: reserva ? "La financiera retiene la reserva: se libera desde Cartera › Financieras." : null,
    metodo: null,
  };
}
