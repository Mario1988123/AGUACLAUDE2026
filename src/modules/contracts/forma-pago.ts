/**
 * Forma de pago de las cuotas del contrato (Mario 2026-12-04): todo contrato
 * con cuota mensual tiene que tenerla. Lógica PURA, sin BD.
 *
 * `contracts.payment_method_recurring` admite 'direct_debit' | 'transfer' |
 * 'financing' (migración 20261205030000). Vacía se sigue tratando como
 * domiciliación en el cron (esContratoDomiciliado) para no romper nada, pero
 * se avisa en la ficha y no se deja firmar sin ella.
 *
 * «Financiera» ('financing', mismo valor que app.payment_method) solo vale
 * para RENTING (Mario 2026-12-04): la cuota la cobra la financiera al
 * cliente, el cron no la genera y la empresa registra lo que le paga la
 * financiera («Registrar cobro de la financiera»).
 */

export const FORMAS_PAGO_CUOTAS = [
  { valor: "direct_debit", etiqueta: "Domiciliación bancaria", detalle: "El banco carga el recibo cada mes (Tadossi)." },
  { valor: "transfer", etiqueta: "Transferencia", detalle: "El cliente transfiere cada mes; queda pendiente hasta cobrarla." },
  { valor: "financing", etiqueta: "Financiera", detalle: "La cuota la cobra la financiera; ella paga a la empresa." },
] as const;

export type FormaPagoCuotas = (typeof FORMAS_PAGO_CUOTAS)[number]["valor"];

/** Formas que se ofrecen según el plan: «Financiera» solo en renting. */
export function formasPagoDelPlan(plan: string | null | undefined): ReadonlyArray<(typeof FORMAS_PAGO_CUOTAS)[number]> {
  return FORMAS_PAGO_CUOTAS.filter((f) => f.valor !== "financing" || plan === "renting");
}

/** null si la forma vale para el plan; si no, el error para el usuario. */
export function errorFormaParaPlan(forma: FormaPagoCuotas, plan: string | null | undefined): string | null {
  if (forma === "financing" && plan !== "renting") return "«Financiera» solo se puede elegir en un renting.";
  return null;
}

/**
 * ¿La cuota mensual la cobra la financiera (y por tanto el cron no la
 * genera ni se factura al cliente)? Renting con financiera asignada o con la
 * forma de pago «Financiera».
 */
export function cuotaLaCobraLaFinanciera(c: {
  plan_type: string | null | undefined;
  financier_id?: string | null;
  payment_method_recurring?: string | null;
}): boolean {
  return c.plan_type === "renting" && (!!c.financier_id || c.payment_method_recurring === "financing");
}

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
  if (!necesitaFormaPago(c)) return false;
  const f = c.payment_method_recurring;
  // «Financiera» en un alquiler no vale: cuenta como que falta.
  return !esFormaPagoCuotas(f) || errorFormaParaPlan(f, c.plan_type) !== null;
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
