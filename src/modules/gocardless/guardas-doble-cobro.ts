/**
 * Guardas de doble cobro entre los tres caminos que pueden cobrar un mismo
 * `contract_payment` (fase A0 del plan de domiciliación, A.2.4):
 *
 *  - en mano («Marcar cobro», `collectContractPaymentAction`);
 *  - cargo de GoCardless (`_createPayment`);
 *  - remesa SEPA en XML (`generateSepaXmlForPendingDebits`).
 *
 * Aquí solo hay lógica pura y dos lecturas de BD que se pueden probar con un
 * cliente falso. Sin "use server": lo importan las acciones.
 */

import { ESTADOS_GC_VIVOS } from "./estados";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export const MENSAJE_EN_REMESA = "Está en una remesa SEPA: cancela la remesa antes de cobrarlo de otra forma";
export const MENSAJE_CARGO_GC_VIVO = "Hay un cargo de GoCardless en curso para este pago: espera a que se confirme o falle";
export const MENSAJE_PAGO_CAMBIADO = "Este pago ha cambiado mientras lo registrabas: recarga la página y vuelve a intentarlo";

/**
 * Guarda 1: ¿se puede registrar a mano (cobrar, posponer o editar) este pago?
 * Devuelve el motivo si no, o null si se puede.
 */
export function motivoBloqueoCobroManual(
  pago: { sepa_batch_id: string | null },
  cargosGcVivos: number,
): string | null {
  if (pago.sepa_batch_id) return MENSAJE_EN_REMESA;
  if (cargosGcVivos > 0) return MENSAJE_CARGO_GC_VIVO;
  return null;
}

/** Guarda 4: ¿se puede lanzar un cargo de GoCardless contra este pago? */
export function motivoBloqueoCargoGc(pago: { status: string; sepa_batch_id: string | null }): string | null {
  if (pago.status !== "pending") return `Ese pago no está pendiente (estado: ${pago.status})`;
  if (pago.sepa_batch_id) return "Ese pago ya está en una remesa SEPA: cancela la remesa antes de cobrarlo por GoCardless";
  return null;
}

/** Guarda 3: la remesa se queda solo con los pagos sin cargo de GoCardless vivo. */
export function sinCargoGcVivo<T extends { id: string }>(pagos: T[], conCargoVivo: ReadonlySet<string>): T[] {
  return pagos.filter((p) => !conCargoVivo.has(p.id));
}

/**
 * Cuántos cargos de GoCardless vivos (pueden acabar cobrando) tiene un pago.
 * Falla cerrado: si la lectura da error, lanza, y quien llama no cobra.
 */
export async function contarCargosGcVivos(db: Db, companyId: string, contractPaymentId: string): Promise<number> {
  const { count, error } = await db
    .from("gocardless_payments")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId)
    .eq("contract_payment_id", contractPaymentId)
    .in("status", [...ESTADOS_GC_VIVOS]);
  if (error) throw new Error(`No se pudo comprobar GoCardless: ${error.message}`);
  return count ?? 0;
}

/** Ids de pagos (de la lista) con algún cargo de GoCardless vivo. Falla cerrado. */
export async function idsConCargoGcVivo(db: Db, companyId: string, ids: string[]): Promise<Set<string>> {
  const vivos = new Set<string>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await db
      .from("gocardless_payments")
      .select("contract_payment_id")
      .eq("company_id", companyId)
      .in("contract_payment_id", ids.slice(i, i + 150))
      .in("status", [...ESTADOS_GC_VIVOS]);
    if (error) throw new Error(`No se pudo comprobar GoCardless: ${error.message}`);
    for (const r of (data ?? []) as Array<{ contract_payment_id: string | null }>) {
      if (r.contract_payment_id) vivos.add(r.contract_payment_id);
    }
  }
  return vivos;
}

/**
 * Cuántas filas tocó un `update(...).select("id")`. Guarda 2: los updates de
 * cobro llevan condición de estado y, si no tocan nada, alguien lo cambió.
 */
export function filasTocadas(r: { data: unknown; error: { message: string } | null }): number {
  if (r.error) throw new Error(r.error.message);
  return Array.isArray(r.data) ? r.data.length : 0;
}
