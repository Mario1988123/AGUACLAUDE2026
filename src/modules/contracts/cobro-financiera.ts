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
 * No se crea un pago de contrato: el historial de pagos lo pinta como una
 * fila «Cobrado por financiera» (ya validada) a partir de esos campos.
 *
 * Mario 2026-12-04 (2): el cobro SÍ cuenta en caja. Se crea un apunte de
 * cartera validado (método «financing») por el importe REAL, y antes se
 * calcula el NETO ESPERADO con la configuración de la financiera
 * (desgloseFinanciera): capital que paga a la empresa, intereses que se
 * queda (cuotas del cliente − capital) y reserva retenida. Si el real no
 * coincide con el esperado hay que dar un motivo.
 */
import type { FilaHistorial } from "@/modules/invoices/cuotas-estado";

/** Máximo: 1.000.000 € (el mismo tope que el panel de financieras). */
export const MAX_COBRO_FINANCIERA_CENTS = 100_000_000;
/** Cuántos días atrás puede ir la fecha (2 años). */
export const DIAS_ATRAS_COBRO_FINANCIERA = 730;

export const ESTADOS_FINANCIERA_COBRADOS = ["paid_financier", "reserve_pending"] as const;

export const CONCEPTO_COBRO_FINANCIERA = "Cobro de la financiera";

/** Concepto del apunte de cartera de la reserva liberada. */
export const CONCEPTO_RESERVA_FINANCIERA = "Reserva liberada por la financiera";
/** Largo máximo del motivo de diferencia (igual que el CHECK de la migración). */
export const MAX_MOTIVO_DIFERENCIA = 300;

export interface EntradaCobroFinanciera {
  importeCents: unknown;
  /** AAAA-MM-DD (día en Madrid). */
  fecha: unknown;
  reservaPendiente?: unknown;
  /** Por qué el importe real no coincide con el esperado. */
  motivoDiferencia?: unknown;
}

export type CobroFinancieraValidado =
  | { ok: true; importeCents: number; fecha: string; reservaPendiente: boolean; motivoDiferencia: string | null }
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
  const motivo = typeof e.motivoDiferencia === "string" ? e.motivoDiferencia.trim() : "";
  if (motivo.length > MAX_MOTIVO_DIFERENCIA) {
    return { ok: false, error: `El motivo es demasiado largo (máximo ${MAX_MOTIVO_DIFERENCIA} caracteres).` };
  }
  return {
    ok: true,
    importeCents: importe,
    fecha,
    reservaPendiente: e.reservaPendiente === true,
    motivoDiferencia: motivo || null,
  };
}

// ---------------------------------------------------------------------------
// Neto esperado con la configuración de la financiera
// ---------------------------------------------------------------------------

/** Configuración de la financiera (tablas financiers + financier_coefficients). */
export interface ConfigFinanciera {
  nombre: string | null;
  kind: string | null;
  reserve_pct: number | null;
  residual_pct: number | null;
  coeficientes: Array<{ term_months: number; coefficient: number }>;
}

/** Datos del contrato que intervienen en el cálculo. */
export interface ContratoDesglose {
  monthly_cents: number | null;
  duration_months: number | null;
  financier_payment_cents: number | null;
  financier_term_months: number | null;
  financier_coefficient: number | string | null;
  financier_reserve_cents: number | null;
  financier_residual_cents: number | null;
}

/**
 * Desglose de lo que paga la financiera. Serializable (va al cliente).
 *  · capital: lo que la financiera paga a la empresa (el acordado al asignar
 *    la financiera o, si no está, cuota del cliente ÷ coeficiente del plazo);
 *  · intereses: lo que se queda la financiera = cuotas del cliente − capital;
 *  · reserva: lo que retiene y libera después (snapshot del contrato o % de
 *    la financiera sobre el capital);
 *  · residual: informativo (renting puro: lo paga el cliente al final, no
 *    se descuenta del cobro).
 * `capitalCents` null = no hay datos para calcular (`falta` dice qué).
 */
export interface DesgloseFinanciera {
  capitalCents: number | null;
  origenCapital: "acordado" | "coeficiente" | null;
  plazoMeses: number | null;
  coeficiente: number | null;
  cuotaClienteCents: number | null;
  totalCuotasCents: number | null;
  interesesCents: number | null;
  reservaCents: number;
  residualCents: number;
  /** Neto si la financiera RETIENE la reserva (capital − reserva). */
  netoConReservaCents: number | null;
  /** Neto si la financiera lo paga todo de una vez (capital). */
  netoSinReservaCents: number | null;
  falta: string | null;
}

function numero(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function entero(v: unknown): number | null {
  const n = numero(v);
  return n != null && n > 0 ? Math.round(n) : null;
}

export function desgloseFinanciera(c: ContratoDesglose, f: ConfigFinanciera | null): DesgloseFinanciera {
  const plazo = entero(c.financier_term_months) ?? entero(c.duration_months);
  const coefContrato = numero(c.financier_coefficient);
  const coefConfig = plazo != null ? numero(f?.coeficientes.find((x) => Number(x.term_months) === plazo)?.coefficient) : null;
  const coef = coefContrato != null && coefContrato > 0 ? coefContrato : coefConfig != null && coefConfig > 0 ? coefConfig : null;
  const cuota = entero(c.monthly_cents);

  let capital = entero(c.financier_payment_cents);
  let origen: DesgloseFinanciera["origenCapital"] = capital != null ? "acordado" : null;
  if (capital == null && cuota != null && coef != null) {
    capital = Math.round(cuota / coef);
    origen = "coeficiente";
  }

  const totalCuotas = cuota != null && plazo != null ? cuota * plazo : null;
  const intereses = totalCuotas != null && capital != null ? totalCuotas - capital : null;

  const reservaPct = numero(f?.reserve_pct);
  const reserva =
    c.financier_reserve_cents != null && c.financier_reserve_cents >= 0
      ? c.financier_reserve_cents
      : capital != null && reservaPct != null && reservaPct > 0
        ? Math.round((capital * reservaPct) / 100)
        : 0;
  const residualPct = numero(f?.residual_pct);
  const residual =
    c.financier_residual_cents != null && c.financier_residual_cents >= 0
      ? c.financier_residual_cents
      : capital != null && f?.kind === "renting_strict" && residualPct != null && residualPct > 0
        ? Math.round((capital * residualPct) / 100)
        : 0;

  let falta: string | null = null;
  if (capital == null) {
    if (!f) falta = "El contrato no tiene financiera asignada.";
    else if (cuota == null) falta = "El contrato no tiene cuota mensual ni capital acordado con la financiera.";
    else if (plazo == null) falta = "El contrato no tiene plazo.";
    else falta = `${f.nombre ?? "La financiera"} no tiene coeficiente para ${plazo} meses en su configuración.`;
  }

  return {
    capitalCents: capital,
    origenCapital: origen,
    plazoMeses: plazo,
    coeficiente: coef,
    cuotaClienteCents: cuota,
    totalCuotasCents: totalCuotas,
    interesesCents: intereses,
    reservaCents: capital != null ? Math.min(reserva, capital) : reserva,
    residualCents: residual,
    netoConReservaCents: capital != null ? Math.max(capital - Math.min(reserva, capital), 0) : null,
    netoSinReservaCents: capital,
    falta,
  };
}

/** Neto esperado según si la financiera retiene la reserva o no. */
export function netoEsperado(d: DesgloseFinanciera, reservaPendiente: boolean): number | null {
  return reservaPendiente && d.reservaCents > 0 ? d.netoConReservaCents : d.netoSinReservaCents;
}

/**
 * Si el real no coincide con el esperado hace falta un motivo. Sin esperado
 * (configuración incompleta) el real se pone a mano y no se exige motivo.
 */
export function errorDiferencia(importeCents: number, esperadoCents: number | null, motivo: string | null): string | null {
  if (esperadoCents == null || importeCents === esperadoCents) return null;
  if (!motivo || motivo.trim().length < 3) {
    return "El importe no coincide con el esperado: indica el motivo de la diferencia.";
  }
  return null;
}

/** Texto del aviso de diferencia (null si cuadra o no hay esperado). */
export function avisoDiferencia(importeCents: number, esperadoCents: number | null): string | null {
  if (esperadoCents == null || importeCents === esperadoCents) return null;
  const dif = importeCents - esperadoCents;
  const eur = (c: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(c / 100);
  return `Recibido ${eur(importeCents)} y se esperaba ${eur(esperadoCents)}: ${dif > 0 ? "sobran" : "faltan"} ${eur(Math.abs(dif))}.`;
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
export function camposCobroFinanciera(
  v: { importeCents: number; reservaPendiente: boolean; esperadoCents?: number | null; motivoDiferencia?: string | null },
  cuando: string,
) {
  const cuadra = v.esperadoCents == null || v.esperadoCents === v.importeCents;
  return {
    payment_state: v.reservaPendiente ? "reserve_pending" : "paid_financier",
    financier_paid_at: cuando,
    financier_paid_amount_cents: v.importeCents,
    financier_expected_amount_cents: v.esperadoCents ?? null,
    financier_paid_diff_reason: cuadra ? null : (v.motivoDiferencia ?? null),
  };
}

/** Concepto del apunte de cartera del cobro de la financiera. */
export function conceptoApunteFinanciera(financiera: string | null, referencia: string | null): string {
  const base = financiera ? `${CONCEPTO_COBRO_FINANCIERA} (${financiera})` : CONCEPTO_COBRO_FINANCIERA;
  return referencia ? `${base} · ${referencia}` : base;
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
    financier_paid_diff_reason?: string | null;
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
    motivo:
      [
        c.financier_paid_diff_reason ? `Diferencia con lo esperado: ${c.financier_paid_diff_reason}` : null,
        reserva ? "La financiera retiene la reserva: se libera desde Cartera › Financieras." : null,
      ]
        .filter(Boolean)
        .join(" · ") || null,
    metodo: null,
  };
}

// ---------------------------------------------------------------------------
// La financiera es FIJA (Mario 2026-12-04)
// ---------------------------------------------------------------------------

export const ERROR_FINANCIERA_FIJA = "La financiera de un renting firmado es fija: no se puede quitar ni cambiar.";
export const ERROR_FINANCIERA_COBRADA = "El cobro de la financiera ya está registrado: sus datos ya no se pueden cambiar.";

/**
 * ¿Se puede poner `nuevaFinancieraId` (null = quitarla) en este contrato?
 * Antes de firmar, siempre. Firmado: se puede asignar si no tenía, y
 * corregir capital o plazo de la MISMA mientras su cobro siga pendiente;
 * nunca quitarla ni cambiarla por otra.
 */
export function errorCambioFinanciera(
  c: { signed_at: string | null; financier_id: string | null; payment_state: string | null },
  nuevaFinancieraId: string | null,
): string | null {
  if (!c.signed_at) return null;
  if (c.financier_id && nuevaFinancieraId !== c.financier_id) return ERROR_FINANCIERA_FIJA;
  if (c.financier_id && (c.payment_state ?? "pending") !== "pending") return ERROR_FINANCIERA_COBRADA;
  return null;
}
