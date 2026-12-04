/**
 * Lógica PURA de las cuotas mensuales (sin BD). Superauditoría 2026-12-03,
 * tanda 1 (dinero): I3 (anular la factura de una cuota) e I4 (recuperar las
 * cuotas que el cron no generó).
 */

import { prorrateoMesInicio } from "./primera-cuota";

// ---------------------------------------------------------------------------
// I3 · Anular o rectificar la factura de una cuota
// ---------------------------------------------------------------------------

/**
 * Marca en `contract_payments.notes` de una cuota anulada que la oficina
 * quiere que se vuelva a generar. Sin la marca, una cuota anulada cuenta como
 * «mes ya gestionado» y el cron NO la vuelve a crear (si no, una cuota que se
 * anuló a propósito, p. ej. un mes de cortesía, renacería cada noche).
 */
export const MARCA_REGENERAR_CUOTA = "[regenerar cuota]";

const ESTADOS_WALLET_CON_DINERO = ["collected", "pending_settlement", "validated", "settled"];
const ESTADOS_PAGO_CON_DINERO = ["collected_pending_validation", "validated"];

export type AccionCobroCuota =
  /** Pago y wallet pendientes: se cancelan (ya no se domicilia). */
  | { accion: "cancelar" }
  /**
   * No se toca el cobro y se avisa a la oficina: está en una remesa o en un
   * cargo de GoCardless en curso, o ya hay dinero cobrado. Con
   * `desvincularWallet`, el wallet deja de apuntar a la factura anulada (al
   * validarlo fallaría) y vuelve a «pendiente de facturar».
   */
  | { accion: "avisar"; motivo: string; desvincularWallet: boolean }
  | { accion: "nada" };

export function decidirCobroCuotaAlAnular(args: {
  pago: { status: string; sepa_batch_id: string | null } | null;
  cargosGcVivos: number;
  wallet: { status: string } | null;
}): AccionCobroCuota {
  const { pago, wallet } = args;
  if (!pago && !wallet) return { accion: "nada" };
  const walletConDinero = !!wallet && ESTADOS_WALLET_CON_DINERO.includes(wallet.status);
  const pagoConDinero = !!pago && ESTADOS_PAGO_CON_DINERO.includes(pago.status);
  if (walletConDinero || pagoConDinero) {
    return {
      accion: "avisar",
      motivo: "ya hay un cobro registrado de esta cuota: decide si se devuelve o se vuelve a facturar",
      desvincularWallet: walletConDinero,
    };
  }
  if (pago?.sepa_batch_id) {
    return {
      accion: "avisar",
      motivo: "el cobro está en una remesa SEPA: sácalo de la remesa (o cancélala) para que no se cargue al cliente",
      desvincularWallet: false,
    };
  }
  if (args.cargosGcVivos > 0) {
    return {
      accion: "avisar",
      motivo: "hay un cargo de GoCardless en curso para esta cuota: cancélalo en GoCardless",
      desvincularWallet: false,
    };
  }
  const pagoVivo = !!pago && pago.status !== "cancelled";
  const walletVivo = !!wallet && (wallet.status === "pending" || wallet.status === "rejected");
  return pagoVivo || walletVivo ? { accion: "cancelar" } : { accion: "nada" };
}

/** Notas del pago cancelado con la factura (y la marca si se regenera). */
export function notasPagoCuotaAnulada(
  notasPrevias: string | null | undefined,
  referenciaFactura: string,
  regenerar: boolean,
): string {
  const linea = `Cancelado al anular la factura ${referenciaFactura}${regenerar ? ` ${MARCA_REGENERAR_CUOTA}` : ""}`;
  const prev = (notasPrevias ?? "").trim();
  return prev ? `${prev}\n${linea}` : linea;
}

/**
 * ¿El mes ya está gestionado (no hay que generar la cuota)? Sí si hay algún
 * cobro de cuota de ese mes que no esté cancelado, o uno cancelado SIN la
 * marca de regenerar.
 */
export function cuotaMesYaGestionada(
  pagos: ReadonlyArray<{ status: string; notes: string | null }>,
): boolean {
  return pagos.some(
    (p) => p.status !== "cancelled" || !(p.notes ?? "").includes(MARCA_REGENERAR_CUOTA),
  );
}

/** "Cuota mensual · 2026-10" → "2026-10" (null si no es una cuota del cron). */
export function periodoDeConceptoCuota(concepto: string | null | undefined): string | null {
  const c = concepto ?? "";
  if (!/^cuota mensual/i.test(c.trim())) return null;
  return /(\d{4}-\d{2})/.exec(c)?.[1] ?? null;
}

// ---------------------------------------------------------------------------
// I4 · Recuperar cuotas que el cron no generó
// ---------------------------------------------------------------------------

/**
 * [decide] Meses ANTERIORES al actual que el cron recupera si faltan: 2.
 * Un fallo del día 1 se ve en el vigilante de crons en horas; con 2 meses hay
 * margen de sobra y no resucita huecos viejos (en producción hay 2 contratos
 * de pruebas de aquaroo sin cuotas de junio a septiembre, de cuando el cron
 * no funcionaba: con 3 meses se generaría la de septiembre al desplegar).
 */
export const MESES_RECUPERACION_CUOTAS = 2;

function partirMes(m: string): { y: number; mm: number } {
  const r = /^(\d{4})-(\d{2})$/.exec(m);
  if (!r) throw new Error(`Mes no válido: ${m}`);
  return { y: Number(r[1]), mm: Number(r[2]) };
}

export function sumarMesesPeriodo(mes: string, n: number): string {
  const { y, mm } = partirMes(mes);
  const total = y * 12 + (mm - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export interface ContratoParaCuotas {
  /** "AAAA-MM-DD" o ISO: «factura desde» (contrato heredado). */
  billing_starts_at: string | null;
  /** "AAAA-MM-DD": inicio del servicio. */
  service_start_date: string | null;
  /** Pausas YA TERMINADAS (la pausa en curso se excluye antes). Claves de día de Madrid. */
  pausas: ReadonlyArray<{ desde: string; hasta: string }>;
  /** contracts.primera_cuota_mes_siguiente (ausente = false, lo de siempre). */
  primera_cuota_mes_siguiente?: boolean | null;
}

/**
 * ¿Le tocaba cuota al contrato en el mes `mes`? Misma regla que el cron del
 * día 1: tenía que estar facturándose ESE día 1 (no se cobra un mes que
 * empezó a mitad; ver pregunta de negocio 3, que sigue abierta).
 *  - «factura desde» y el inicio del servicio, si existen, ≤ día 1 del mes.
 *  - No estaba pausado el día 1 (pausa terminada que lo cubre → no).
 *  - Sin ninguna fecha de inicio solo se genera el mes EN CURSO (como hacía
 *    el cron del día 1): para meses pasados no se puede saber si ya estaba
 *    activo.
 *
 * Excepción (Mario 2026-12-04): el MES DE INICIO de un contrato que empieza
 * del día 2 al 31 con «1ª cuota este mes» sí toca (en parte proporcional,
 * ver primera-cuota.ts), una vez llegado el día de inicio (`hoy`), si
 * «factura desde» no es posterior al inicio y no estaba pausado ese día.
 * Con «mes siguiente» el mes de inicio no toca (días de cortesía) y la
 * primera cuota es la del mes siguiente, entera. Los contratos que
 * empezaron antes de PRORRATEO_MES_INICIO_DESDE siguen como siempre (solo
 * el día 1 cuenta).
 */
export function contratoFacturableEnMes(
  c: ContratoParaCuotas,
  mes: string,
  mesActual: string,
  /** "AAAA-MM-DD" de hoy (Madrid). Sin él, el prorrateo cuenta desde el mes de inicio. */
  hoy?: string,
): boolean {
  const dia1 = `${mes}-01`;
  const fb = c.billing_starts_at ? c.billing_starts_at.slice(0, 10) : null;
  const fs = c.service_start_date ? c.service_start_date.slice(0, 10) : null;
  if (fs && mes === fs.slice(0, 7) && prorrateoMesInicio(fs, c.primera_cuota_mes_siguiente, 1) !== null) {
    if (hoy && fs > hoy) return false;
    if (fb && fb > fs) return false;
    return !c.pausas.some((p) => p.desde <= fs && fs < p.hasta);
  }
  if (fb && fb > dia1) return false;
  if (fs && fs > dia1) return false;
  if (!fb && !fs && mes !== mesActual) return false;
  for (const p of c.pausas) {
    if (p.desde <= dia1 && dia1 < p.hasta) return false;
  }
  return true;
}

/**
 * Meses (de más antiguo a más reciente) cuya cuota falta: los `mesesAtras`
 * meses anteriores al actual y el actual, que le tocaban al contrato y no
 * están ya gestionados (factura no anulada o cobro de cuota de ese mes).
 */
export function mesesCuotaPendientes(args: {
  mesActual: string;
  mesesAtras?: number;
  contrato: ContratoParaCuotas;
  mesesGestionados: ReadonlySet<string>;
  /** "AAAA-MM-DD" de hoy (Madrid): el prorrateo del mes de inicio espera al día de inicio. */
  hoy?: string;
}): string[] {
  const atras = Math.max(0, args.mesesAtras ?? MESES_RECUPERACION_CUOTAS);
  const out: string[] = [];
  for (let i = atras; i >= 0; i--) {
    const mes = sumarMesesPeriodo(args.mesActual, -i);
    if (args.mesesGestionados.has(mes)) continue;
    if (!contratoFacturableEnMes(args.contrato, mes, args.mesActual, args.hoy)) continue;
    out.push(mes);
  }
  return out;
}

/** Último día del mes "AAAA-MM" → "AAAA-MM-DD" (vencimiento de la cuota). */
export function ultimoDiaMes(mes: string): string {
  const { y, mm } = partirMes(mes);
  const d = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  return `${mes}-${String(d).padStart(2, "0")}`;
}
