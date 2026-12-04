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
 * Con «este mes» (Mario 2026-12-04, «el dinero tiene que cuadrar»): el mes
 * de inicio se cobra en PARTE PROPORCIONAL (del día de inicio a fin de mes),
 * la «1ª cuota» se descuenta de ese prorrateo y lo que sobre, del mes
 * siguiente (`cuotaPendienteTrasPrimeraCuota`).
 * Si la fecha de inicio acaba siendo del 1 al 15, la marca no se aplica y
 * nada de esto cambia (cuota completa del mes de inicio).
 *
 * Lógica pura, sin BD.
 */

import { dividirRedondeando } from "./importes";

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

// ---------------------------------------------------------------------------
// Parte proporcional del mes de inicio (Mario 2026-12-04)
// ---------------------------------------------------------------------------

/** Días que tiene el mes "AAAA-MM". */
export function diasDelMesCuota(mes: string): number {
  return new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
}

/**
 * [decide] Primer mes de inicio al que se aplica el prorrateo. Los contratos
 * que empezaron antes se vendieron con la regla anterior (el cron no cobraba
 * su mes de inicio) y, como la recuperación de cuotas mira 2 meses atrás, sin
 * este corte el cron les cobraría ahora, de golpe, octubre o noviembre.
 */
export const PRORRATEO_MES_INICIO_DESDE = "2026-12";

export interface ProrrateoMesInicio {
  /** "AAAA-MM" del mes de inicio. */
  mes: string;
  /** Día de inicio (16–31) y último día del mes, ambos incluidos. */
  diaDesde: number;
  diaHasta: number;
  /** Días cobrados (diaHasta − diaDesde + 1) y días del mes. */
  dias: number;
  diasMes: number;
  /** cuota × dias / diasMes, redondeado a céntimos (mitad lejos del cero). */
  importeCents: number;
}

/**
 * Inicio después del día 15 con «1ª cuota este mes» (lo que queda si no se
 * eligió «el mes siguiente»): el mes de inicio se cobra en PARTE
 * PROPORCIONAL, del día de inicio al último del mes, ambos incluidos.
 * Null en cualquier otro caso (inicio del 1 al 15, «mes siguiente», sin
 * fecha válida, sin cuota o mes de inicio anterior a
 * PRORRATEO_MES_INICIO_DESDE): esos casos no cambian.
 */
export function prorrateoMesInicio(
  serviceStartDate: string | null | undefined,
  primeraCuotaMesSiguiente: boolean | null | undefined,
  monthlyCents: number,
): ProrrateoMesInicio | null {
  if (!puedeElegirMesPrimeraCuota(serviceStartDate)) return null;
  if (primeraCuotaMesSiguiente === true) return null;
  if (!Number.isInteger(monthlyCents) || monthlyCents <= 0) return null;
  const mes = mesDeFecha(serviceStartDate)!;
  if (mes < PRORRATEO_MES_INICIO_DESDE) return null;
  const diaDesde = diaDeFecha(serviceStartDate)!;
  const diasMes = diasDelMesCuota(mes);
  const dias = diasMes - diaDesde + 1;
  return {
    mes,
    diaDesde,
    diaHasta: diasMes,
    dias,
    diasMes,
    importeCents: dividirRedondeando(monthlyCents * dias, diasMes),
  };
}

/** «diciembre, proporcional del 20 al 31» (para conceptos de factura y cobro). */
export function textoProrrateo(p: ProrrateoMesInicio): string {
  const n = MESES_NOMBRE[Number(p.mes.slice(5, 7)) - 1] ?? p.mes;
  return `${n}, proporcional del ${p.diaDesde} al ${p.diaHasta}`;
}

/**
 * Textos de la cuota de un mes. «Cuota mensual · AAAA-MM» va siempre delante:
 * es lo que buscan la idempotencia (ilike «Cuota mensual%AAAA-MM%») y
 * `periodoDeConceptoCuota`. `linea` es null si es la cuota completa de siempre.
 */
export function textosCuotaMes(args: {
  monthLabel: string;
  prorrateo: ProrrateoMesInicio | null;
  /** Importe a cobrar y el del mes antes de descontar la 1ª cuota. */
  pendiente: number;
  bruto: number;
}): { sufijo: string; linea: string | null } {
  const { monthLabel, prorrateo } = args;
  const sufijo = prorrateo && prorrateo.mes === monthLabel ? ` (${textoProrrateo(prorrateo)})` : "";
  const dias = sufijo && prorrateo ? `: ${prorrateo.dias} de ${prorrateo.diasMes} días` : "";
  const descuento = args.pendiente < args.bruto ? " · descontada la 1ª cuota cobrada al firmar" : "";
  return {
    sufijo,
    linea: sufijo || descuento ? `Cuota mensual · ${monthLabel}${sufijo}${dias}${descuento}` : null,
  };
}

/**
 * Importe del mes ANTES de descontar la «1ª cuota»:
 *  - mes de inicio con «mes siguiente» → 0 (no se cobra);
 *  - mes de inicio después del 15 con «este mes» → parte proporcional;
 *  - cualquier otro mes (y el de inicio del 1 al 15) → cuota completa.
 */
export function importeBrutoMes(args: {
  monthLabel: string;
  serviceStartDate: string | null | undefined;
  monthlyCents: number;
  primeraCuotaMesSiguiente?: boolean | null;
}): number {
  const mesInicio = mesDeFecha(args.serviceStartDate);
  if (!mesInicio || args.monthLabel !== mesInicio) return args.monthlyCents;
  if (args.primeraCuotaMesSiguiente === true && puedeElegirMesPrimeraCuota(args.serviceStartDate)) return 0;
  const p = prorrateoMesInicio(args.serviceStartDate, args.primeraCuotaMesSiguiente, args.monthlyCents);
  return p ? p.importeCents : args.monthlyCents;
}

/**
 * Importe que queda por cobrar del mes `monthLabel` tras descontar la
 * «1ª cuota» cobrada al firmar.
 *
 * La 1ª cuota es un saldo a favor del cliente que se va gastando mes a mes
 * desde el mes de inicio (lo que vale cada mes según `importeBrutoMes`): con
 * «este mes» y prorrateo, primero cubre la parte proporcional y lo que sobre
 * se descuenta del mes siguiente; con «mes siguiente», el de inicio vale 0 y
 * se descuenta del siguiente. Si aún sobrara, pasa al mes de después: nunca
 * se cobra dos veces ni se pierde saldo. Sin fecha de inicio no descuenta
 * (comportamiento de siempre) y los meses anteriores al de inicio tampoco.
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
  const mesInicio = mesDeFecha(serviceStartDate);
  const bruto = importeBrutoMes(args);
  if (!mesInicio) return monthlyCents;
  if (bruto <= 0) return 0;
  if (!(primeraCuotaCents > 0) || monthLabel < mesInicio) return bruto;
  // Saldo de la 1ª cuota que llega a este mes tras gastar los anteriores.
  let saldo = primeraCuotaCents;
  for (let m = mesInicio; m < monthLabel && saldo > 0; m = mesSiguienteDe(m)) {
    saldo -= Math.min(saldo, importeBrutoMes({ ...args, monthLabel: m }));
  }
  return Math.max(0, bruto - saldo);
}

// ---------------------------------------------------------------------------
// Cambiar la elección después de firmar (Mario 2026-12-04)
// ---------------------------------------------------------------------------

const MESES_NOMBRE = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** «diciembre de 2026» de un "AAAA-MM". */
export function nombreMesConAnyo(mes: string): string {
  const n = MESES_NOMBRE[Number(mes.slice(5, 7)) - 1];
  return n ? `${n} de ${mes.slice(0, 4)}` : mes;
}

/**
 * Fecha con la que el generador de cuotas decide: `service_start_date` si ya
 * la tiene (es la que lee create-core); si no, la acordada (al instalar,
 * service_start_date = acordada).
 */
export function fechaInicioParaPrimeraCuota(c: {
  service_start_date?: string | null;
  fecha_inicio_acordada?: string | null;
}): string | null {
  return mesDeFecha(c.service_start_date) ? c.service_start_date!.slice(0, 10) : (c.fecha_inicio_acordada ?? null);
}

export type EstadoCambioPrimeraCuota =
  | { puede: true; mesInicio: string; mesSiguiente: string }
  | {
      puede: false;
      motivo: string;
      /** Hay cuota del mes de inicio o del siguiente: la elección ya se aplicó al dinero. */
      bloqueadaPorCuota: boolean;
    };

/**
 * ¿Se puede cambiar «1ª cuota este mes / el mes siguiente» ya firmado?
 *
 * La elección decide cuánto se cobra del MES DE INICIO (con «mes siguiente»,
 * 0) y del MES SIGUIENTE (con «mes siguiente», ahí se descuenta la «1ª cuota»
 * cobrada al firmar). El cron solo lo aplica al generar cada mes y una
 * omisión no deja rastro, así que mientras NINGUNO de esos dos meses tenga
 * cuota generada (factura no anulada, cobro de cuota gestionado o apunte de
 * wallet vivo), cambiarla no cobra dos veces ni se salta un mes: el cron
 * aplicará la elección nueva. En cuanto uno de los dos la tiene, se bloquea.
 *
 * Solo administración (company_admin o superadmin), contratos con cuota
 * mensual que empiezan después del 15 y que no estén cancelados ni terminados.
 */
export function estadoCambioPrimeraCuota(args: {
  fechaInicio: string | null | undefined;
  status: string;
  planType: string | null | undefined;
  monthlyCents: number | null | undefined;
  esAdmin: boolean;
  /** Meses "AAAA-MM" del contrato que ya tienen cuota generada. */
  mesesConCuota: ReadonlyArray<string>;
}): EstadoCambioPrimeraCuota {
  const no = (motivo: string, bloqueadaPorCuota = false): EstadoCambioPrimeraCuota => ({
    puede: false,
    motivo,
    bloqueadaPorCuota,
  });
  if (!["rental", "renting"].includes(args.planType ?? "") || !((args.monthlyCents ?? 0) > 0)) {
    return no("El contrato no tiene cuota mensual.");
  }
  if (args.status === "cancelled") return no("El contrato está cancelado.");
  if (args.status === "completed") return no("El contrato está terminado.");
  if (!puedeElegirMesPrimeraCuota(args.fechaInicio)) {
    return no("Empieza entre el día 1 y el 15: la primera cuota es siempre la de ese mes.");
  }
  const mesInicio = mesDeFecha(args.fechaInicio)!;
  const mesSig = mesSiguienteDe(mesInicio);
  const generados = new Set(args.mesesConCuota);
  for (const mes of [mesInicio, mesSig]) {
    if (generados.has(mes)) {
      return no(
        `Ya se generó la cuota de ${nombreMesConAnyo(mes)}: cambiarla ahora descuadraría lo cobrado.`,
        true,
      );
    }
  }
  if (!args.esAdmin) return no("Solo la administración de la empresa puede cambiarla.");
  return { puede: true, mesInicio, mesSiguiente: mesSig };
}
