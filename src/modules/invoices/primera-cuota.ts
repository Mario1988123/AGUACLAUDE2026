/**
 * «1ª cuota al firmar» frente a la cuota mensual del cron (auditoría
 * 2026-12-03, tanda 1, pregunta 2).
 *
 * Al firmar un alquiler con `charge_first_payment_now`, el contrato nace con
 * un cobro «1ª cuota · <producto>» (contracts/actions.ts). Esa cuota paga el
 * MES DE INICIO del servicio (mes de `service_start_date`). El cron del día 1
 * (y el botón «Generar cuotas») cobran el mes en curso a todo contrato activo,
 * así que cuando el contrato ya está activo en su mes de inicio —empieza el
 * día 1, que es el «gesto comercial» de poner el inicio el 1, o se genera a
 * mano a mitad de mes— ese mes se cobraba dos veces.
 *
 * Regla: la cuota del mes de inicio descuenta lo ya cobrado como «1ª cuota»;
 * si lo cubre entero, no se genera. Otros meses y contratos sin «1ª cuota»
 * no cambian.
 *
 * Lógica pura, sin BD.
 */

/** Concepto de los cobros de 1ª cuota (contrato y prueba gratuita). */
export const PATRON_PRIMERA_CUOTA = "1ª cuota%";

/** "AAAA-MM" de una fecha "AAAA-MM-DD…"; null si no lo parece. */
export function mesDeFecha(fecha: string | null | undefined): string | null {
  if (typeof fecha !== "string") return null;
  const m = /^(\d{4})-(\d{2})/.exec(fecha);
  return m ? `${m[1]}-${m[2]}` : null;
}

/**
 * Importe que queda por cobrar del mes `monthLabel` tras descontar la
 * «1ª cuota» cobrada al firmar. Solo descuenta en el mes de inicio del
 * servicio; sin fecha de inicio, no descuenta (comportamiento de siempre).
 */
export function cuotaPendienteTrasPrimeraCuota(args: {
  monthLabel: string;
  serviceStartDate: string | null | undefined;
  monthlyCents: number;
  /** Suma de los cobros «1ª cuota» no cancelados del contrato. */
  primeraCuotaCents: number;
}): number {
  const { monthLabel, serviceStartDate, monthlyCents, primeraCuotaCents } = args;
  if (!(primeraCuotaCents > 0)) return monthlyCents;
  if (mesDeFecha(serviceStartDate) !== monthLabel) return monthlyCents;
  return Math.max(0, monthlyCents - primeraCuotaCents);
}
