/**
 * Forma de pago de las cuotas del contrato (Mario 2026-12-04): todo contrato
 * con cuota mensual tiene que tenerla. Lógica PURA, sin BD.
 *
 * `contracts.payment_method_recurring` admite 'direct_debit' | 'transfer'.
 * Vacía se sigue tratando como domiciliación en el cron (esContratoDomiciliado)
 * para no romper nada, pero se avisa en la ficha y no se deja firmar sin ella.
 */

export const FORMAS_PAGO_CUOTAS = [
  { valor: "direct_debit", etiqueta: "Domiciliación bancaria", detalle: "El banco carga el recibo cada mes (Tadossi)." },
  { valor: "transfer", etiqueta: "Transferencia", detalle: "El cliente transfiere cada mes; queda pendiente hasta cobrarla." },
] as const;

export type FormaPagoCuotas = (typeof FORMAS_PAGO_CUOTAS)[number]["valor"];

export const TEXTO_FALTA_FORMA_PAGO = "Forma de pago de las cuotas";

export function esFormaPagoCuotas(v: unknown): v is FormaPagoCuotas {
  return FORMAS_PAGO_CUOTAS.some((f) => f.valor === v);
}

export function etiquetaFormaPago(v: string | null | undefined): string {
  return FORMAS_PAGO_CUOTAS.find((f) => f.valor === v)?.etiqueta ?? "Sin indicar";
}

export interface ContratoFormaPago {
  plan_type: string | null | undefined;
  monthly_cents?: number | null;
  financier_id?: string | null;
  payment_method_recurring?: string | null;
}

/**
 * ¿El contrato tiene cuota mensual que cobra la empresa? Alquiler o renting
 * con cuota; el renting con financiera NO (la cobra la financiera y el cron
 * no la genera). `monthly_cents` ausente (p. ej. aún sin contrato) cuenta
 * como «con cuota» si el plan es de cuotas.
 */
export function necesitaFormaPago(c: ContratoFormaPago): boolean {
  if (c.plan_type !== "rental" && c.plan_type !== "renting") return false;
  if (c.plan_type === "renting" && c.financier_id) return false;
  if (c.monthly_cents === undefined) return true;
  return (c.monthly_cents ?? 0) > 0;
}

export function faltaFormaPago(c: ContratoFormaPago): boolean {
  return necesitaFormaPago(c) && !esFormaPagoCuotas(c.payment_method_recurring);
}

/** Estados en los que se avisa en la ficha (un contrato cerrado ya no cobra). */
export function avisarFaltaFormaPago(c: ContratoFormaPago & { status: string }): boolean {
  return !["cancelled", "completed"].includes(c.status) && faltaFormaPago(c);
}

/**
 * Quién la fija. Vacía: quien puede editar el contrato (comercial que firma
 * incluido). Ya puesta: solo administración o dirección comercial (como hasta
 * ahora en el panel SEPA).
 */
export function puedeFijarFormaPago(args: {
  actual: string | null | undefined;
  esAdminODirector: boolean;
  puedeEditarContrato: boolean;
}): boolean {
  if (args.esAdminODirector) return true;
  return !esFormaPagoCuotas(args.actual) && args.puedeEditarContrato;
}
