/**
 * Fin del renting y mantenimientos incluidos (Mario 2026-12-04). Lógica
 * PURA, sin BD.
 *
 * Un renting termina de pagarse al acabar el plazo financiado: inicio
 * contractual (`inicioContractual`, el mismo que la permanencia: instalación
 * o fecha acordada; día 1 del mes siguiente con «1ª cuota el mes siguiente»)
 * + plazo (meses de la financiera o, si no, duración del contrato). La fecha
 * que se devuelve es el PRIMER día fuera del renting.
 *
 * Si el contrato tenía mantenimientos incluidos, a partir de ahí se cobran.
 * Se engancha a la regla «EMPEZAR A PAGAR» de los equipos
 * (src/modules/mant-incluido/logica.ts: la visita anual k es gratis si
 * k ≤ N): N = nº de aniversarios de la instalación ANTES del fin del renting.
 * Con eso la ficha, el cierre de la visita (precio equipo › cliente › modelo
 * › empresa) y /mantenimientos/empiezan-a-pagar ya cobran lo posterior.
 */
import { diferenciaDiasClave, sumarMesesClave } from "@/modules/scheduling/fechas-madrid";
import { inicioContractual } from "@/modules/invoices/primera-cuota";
import { N_MAXIMO } from "@/modules/mant-incluido/logica";

export const DIAS_AVISO_FIN_RENTING = 60;
export const KIND_FIN_RENTING = "contract.renting_ending";
/** Quién recibe el aviso: la oficina de mantenimientos (esOficinaMant). */
export const ROLES_AVISO_FIN_RENTING = ["company_admin", "technical_director", "commercial_director"];

export interface ContratoRenting {
  plan_type: string | null;
  status: string | null;
  signed_at: string | null;
  duration_months: number | null;
  financier_term_months: number | null;
  service_start_date: string | null;
  fecha_inicio_acordada: string | null;
  primera_cuota_mes_siguiente?: boolean | null;
}

const RE_CLAVE = /^\d{4}-\d{2}-\d{2}$/;

/** Meses del plazo financiado (financiera > duración del contrato). */
export function plazoRenting(c: Pick<ContratoRenting, "duration_months" | "financier_term_months">): number | null {
  for (const v of [c.financier_term_months, c.duration_months]) {
    if (typeof v === "number" && Number.isInteger(v) && v > 0) return v;
  }
  return null;
}

/** Inicio contractual del renting (AAAA-MM-DD) o null si aún no se sabe. */
export function inicioRenting(c: ContratoRenting): string | null {
  const v = c.service_start_date ?? c.fecha_inicio_acordada;
  const clave = v ? String(v).slice(0, 10) : null;
  if (!clave || !RE_CLAVE.test(clave)) return null;
  return inicioContractual(clave, c.primera_cuota_mes_siguiente);
}

/**
 * Primer día FUERA del renting (AAAA-MM-DD). Null si no es un renting
 * firmado y vivo, o si falta el inicio o el plazo.
 */
export function finRenting(c: ContratoRenting): string | null {
  if (c.plan_type !== "renting" || !c.signed_at) return null;
  if (c.status === "cancelled" || c.status === "draft") return null;
  const inicio = inicioRenting(c);
  const plazo = plazoRenting(c);
  if (!inicio || !plazo) return null;
  return sumarMesesClave(inicio, plazo);
}

/**
 * N (mantenimientos anuales incluidos) para un equipo instalado el día
 * `installedAt`: aniversarios de la instalación estrictamente antes del fin
 * del renting. Ej.: instalado el 2026-01-10, renting de 48 meses desde el
 * 2026-01-01 → fin 2030-01-01 → aniversarios 2027, 2028, 2029 → N = 3 (la
 * visita de 2030 ya se cobra). Igual que «renting de M meses → M/12 − 1»
 * cuando instalación e inicio coinciden.
 */
export function nHastaFinRenting(installedAt: string | null, fin: string | null): number | null {
  const inst = installedAt ? String(installedAt).slice(0, 10) : null;
  if (!inst || !RE_CLAVE.test(inst) || !fin || !RE_CLAVE.test(fin)) return null;
  let n = 0;
  for (let k = 1; k <= N_MAXIMO + 1; k++) {
    if (sumarMesesClave(inst, 12 * k) < fin) n = k;
    else break;
  }
  return Math.min(n, N_MAXIMO);
}

export interface EquipoMantRenting {
  mant_incluidos_n: number | null;
  mant_incluido_origen: string | null;
  /** Mantenimiento por máquina: false = esa máquina no lo lleva incluido. */
  mant_incluido_contrato?: boolean | null;
}

/**
 * N que hay que escribir en el equipo (null = no tocarlo).
 * [decide] Solo se rellena si no tiene dato o si su dato vino del renting:
 * un N puesto a mano, de venta o de importación no se pisa.
 */
export function nuevoNEquipo(eq: EquipoMantRenting, nCalculado: number | null): number | null {
  if (nCalculado == null) return null;
  if (eq.mant_incluido_contrato === false) return null;
  if (eq.mant_incluidos_n != null && eq.mant_incluido_origen !== "renting") return null;
  return eq.mant_incluidos_n === nCalculado ? null : nCalculado;
}

/** Días hasta el fin (negativo si ya pasó). */
export function diasHastaFinRenting(c: ContratoRenting, hoy: string): number | null {
  const fin = finRenting(c);
  return fin ? diferenciaDiasClave(hoy, fin) : null;
}

/** ¿Toca avisar a la oficina? Entre 0 y 60 días para el fin (incluidos). */
export function tocaAvisoFinRenting(c: ContratoRenting, hoy: string): boolean {
  const d = diasHastaFinRenting(c, hoy);
  return d !== null && d >= 0 && d <= DIAS_AVISO_FIN_RENTING;
}

/** «31/12/2029»: último día del renting (el anterior al fin). */
export function ultimoDiaRentingLegible(fin: string): string {
  const d = new Date(`${fin}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10).split("-").reverse().join("/");
}
