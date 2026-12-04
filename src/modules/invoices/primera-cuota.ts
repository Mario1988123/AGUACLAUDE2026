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
 * Inicio después del día 15 (Mario 2026-12-04): AL FIRMAR se elige si la
 * primera cuota es de ese mes (lo de siempre) o del mes siguiente
 * (`contracts.primera_cuota_mes_siguiente`). Con «mes siguiente»:
 *  - el mes de inicio no se cobra (la cuota empieza el mes siguiente);
 *  - la «1ª cuota» cobrada al firmar paga el MES SIGUIENTE al de inicio, y es
 *    ese mes el que se descuenta.
 * Si la fecha de inicio acaba siendo del 1 al 15, la marca no se aplica.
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

/** Último día del mes que aún cuenta como «primera quincena» (igual que DIA_CORTE_PRORRATA). */
export const DIA_CORTE_PRIMERA_CUOTA = 15;

/** Día del mes (1–31) de una fecha "AAAA-MM-DD…" que exista; null si no. */
export function diaDeFecha(fecha: string | null | undefined): number | null {
  if (typeof fecha !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  if (!m) return null;
  const anyo = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12) return null;
  const ultimo = new Date(Date.UTC(anyo, mes, 0)).getUTCDate();
  return dia >= 1 && dia <= ultimo ? dia : null;
}

/** Se puede elegir el mes de la 1ª cuota solo si el contrato empieza después del día 15. */
export function puedeElegirMesPrimeraCuota(fechaInicio: string | null | undefined): boolean {
  const d = diaDeFecha(fechaInicio);
  return d !== null && d > DIA_CORTE_PRIMERA_CUOTA;
}

/** Valor a guardar en `contracts.primera_cuota_mes_siguiente`: solo true si se eligió Y empieza después del 15. */
export function primeraCuotaMesSiguienteAGuardar(fechaInicio: string | null | undefined, elegido: boolean): boolean {
  return elegido === true && puedeElegirMesPrimeraCuota(fechaInicio);
}

/** "AAAA-MM" del mes siguiente ("2026-12" → "2027-01"). */
export function mesSiguienteDe(mes: string): string {
  const y = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/**
 * Mes ("AAAA-MM") al que corresponde la 1ª cuota: el de inicio, o el siguiente
 * si se eligió así al firmar y empieza después del 15. Null sin fecha de inicio.
 */
export function mesDeLaPrimeraCuota(
  serviceStartDate: string | null | undefined,
  primeraCuotaMesSiguiente: boolean | null | undefined,
): string | null {
  const inicio = mesDeFecha(serviceStartDate);
  if (!inicio) return null;
  return primeraCuotaMesSiguiente === true && puedeElegirMesPrimeraCuota(serviceStartDate)
    ? mesSiguienteDe(inicio)
    : inicio;
}

/**
 * Importe que queda por cobrar del mes `monthLabel` tras descontar la
 * «1ª cuota» cobrada al firmar. Solo descuenta en el mes que paga la 1ª cuota
 * (el de inicio, o el siguiente si se eligió al firmar); sin fecha de inicio,
 * no descuenta (comportamiento de siempre). Con «mes siguiente», el mes de
 * inicio queda a 0 (no se cobra), haya o no 1ª cuota cobrada.
 */
export function cuotaPendienteTrasPrimeraCuota(args: {
  monthLabel: string;
  serviceStartDate: string | null | undefined;
  monthlyCents: number;
  /** Suma de los cobros «1ª cuota» no cancelados del contrato. */
  primeraCuotaCents: number;
  /** contracts.primera_cuota_mes_siguiente (false/ausente = lo de siempre). */
  primeraCuotaMesSiguiente?: boolean | null;
}): number {
  const { monthLabel, serviceStartDate, monthlyCents, primeraCuotaCents } = args;
  const mesPagado = mesDeLaPrimeraCuota(serviceStartDate, args.primeraCuotaMesSiguiente);
  const mesInicio = mesDeFecha(serviceStartDate);
  // «Mes siguiente»: la cuota empieza el mes siguiente; el de inicio no se cobra.
  if (mesPagado && mesInicio && mesPagado !== mesInicio && monthLabel === mesInicio) return 0;
  if (!(primeraCuotaCents > 0)) return monthlyCents;
  if (mesPagado !== monthLabel) return monthlyCents;
  return Math.max(0, monthlyCents - primeraCuotaCents);
}
