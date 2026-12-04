/**
 * Impagos de cobro EN MANO (investigación 2026-12-03, B8). Lógica pura.
 *
 * Solo pagos de contrato que se cobran en mano: efectivo, tarjeta, bizum,
 * transferencia o «cobrar en oficina». NADA de domiciliados ni financiados:
 * Tadossi y GoCardless no se controlan desde el CRM (Mario 2026-12-03).
 *
 * Cuándo cuentan como vencidos [decide]:
 *   · «cobrar en oficina»      → 7 días desde que se mandó a oficina
 *                                (o desde la instalación si no consta);
 *   · on_signature             → 7 días desde la firma;
 *   · on_installation          → 3 días desde la instalación completada;
 *   · intermediate             → 7 días desde la instalación completada;
 *   · periodic (cuotas)        → no cuentan: no tienen fecha de vencimiento
 *                                guardada (las cuotas en mano no existen hoy).
 * Solo el estado `pending`: `collected_pending_validation` ya está cobrado.
 * Aviso a la oficina como mucho una vez por pago y semana.
 */
import { diferenciaDiasClave, sumarDiasClave, claveDiaMadrid } from "@/modules/scheduling/fechas-madrid";

export const METODOS_EN_MANO = ["cash", "card", "bizum", "transfer"] as const;
export const GRACIA_DIAS = {
  oficina: 7,
  on_signature: 7,
  on_installation: 3,
  intermediate: 7,
} as const;
export const DIAS_ENTRE_AVISOS_IMPAGO = 7;
export const KIND_IMPAGO_EN_MANO = "contract_payment.overdue_in_hand";
export const ROLES_OFICINA_COBROS = ["company_admin"];

export interface PagoEnMano {
  id: string;
  contract_id: string;
  method: string | null;
  moment: string | null;
  status: string;
  cobrar_en_oficina: boolean | null;
  cobrar_en_oficina_at: string | null;
}

export interface ContextoPago {
  /** Instante de la firma del contrato. */
  firmadoEn: string | null;
  /** Instante en que se completó la instalación del contrato. */
  instaladoEn: string | null;
}

export function esCobroEnMano(p: PagoEnMano): boolean {
  if (p.status !== "pending") return false;
  if (p.cobrar_en_oficina) return true;
  if (!p.method || !(METODOS_EN_MANO as readonly string[]).includes(p.method)) return false;
  return p.moment !== "periodic";
}

/** Clave YYYY-MM-DD desde la que el pago se considera vencido, o null. */
export function venceEl(p: PagoEnMano, ctx: ContextoPago): string | null {
  if (!esCobroEnMano(p)) return null;
  const desde = (instante: string | null, dias: number) =>
    instante ? sumarDiasClave(claveDiaMadrid(instante), dias) : null;
  if (p.cobrar_en_oficina) {
    return desde(p.cobrar_en_oficina_at ?? ctx.instaladoEn, GRACIA_DIAS.oficina);
  }
  switch (p.moment) {
    case "on_signature":
      return desde(ctx.firmadoEn, GRACIA_DIAS.on_signature);
    case "on_installation":
      return desde(ctx.instaladoEn, GRACIA_DIAS.on_installation);
    case "intermediate":
      return desde(ctx.instaladoEn, GRACIA_DIAS.intermediate);
    default:
      return null;
  }
}

/** Días de retraso (> 0 si está vencido); null si no vence o no aplica. */
export function diasRetraso(p: PagoEnMano, ctx: ContextoPago, hoy: string): number | null {
  const vence = venceEl(p, ctx);
  if (!vence) return null;
  const d = diferenciaDiasClave(vence, hoy);
  return d > 0 ? d : null;
}

/** ¿Se puede volver a avisar? Nunca avisado, o hace 7 días o más. */
export function puedeAvisarImpago(ultimoAviso: string | null, ahora: Date): boolean {
  if (!ultimoAviso) return true;
  return ahora.getTime() - new Date(ultimoAviso).getTime() >= DIAS_ENTRE_AVISOS_IMPAGO * 86_400_000 - 3_600_000;
}

export function nombreMetodo(p: PagoEnMano): string {
  if (p.cobrar_en_oficina) return "pago en oficina";
  switch (p.method) {
    case "cash":
      return "efectivo";
    case "card":
      return "tarjeta";
    case "bizum":
      return "bizum";
    case "transfer":
      return "transferencia";
    default:
      return p.method ?? "en mano";
  }
}
