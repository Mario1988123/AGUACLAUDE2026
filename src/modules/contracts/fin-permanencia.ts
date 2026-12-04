/**
 * Fin de permanencia de un contrato (investigación 2026-12-03, B6). Lógica
 * pura, sin BD.
 *
 * Fin = inicio del servicio + `permanence_months`. El inicio es
 * `service_start_date` (se rellena al instalar) y, si aún no está,
 * `fecha_inicio_acordada`. [decide] No se usa la fecha de firma: un contrato
 * firmado y sin instalar todavía no corre la permanencia.
 *
 * Con «1ª cuota el mes siguiente» (Mario 2026-12-04) el contrato empieza el
 * día 1 del mes siguiente a esa fecha (`inicioContractual`): los días hasta
 * fin de mes son de cortesía y no cuentan para la permanencia.
 *
 * Solo cuentan los contratos ACTIVOS con permanencia > 0. El aviso al
 * comercial sale cuando faltan 30 días o menos (y no ha pasado), una sola vez
 * por contrato.
 */
import { diferenciaDiasClave, sumarMesesClave } from "@/modules/scheduling/fechas-madrid";
import { inicioContractual } from "@/modules/invoices/primera-cuota";

export const DIAS_AVISO_FIN_PERMANENCIA = 30;
export const KIND_FIN_PERMANENCIA = "contract.permanence_ending";

export interface ContratoPermanencia {
  status: string;
  permanence_months: number | null;
  service_start_date: string | null;
  fecha_inicio_acordada: string | null;
  /** contracts.primera_cuota_mes_siguiente (ausente = false). */
  primera_cuota_mes_siguiente?: boolean | null;
}

/** Clave YYYY-MM-DD del inicio del servicio (instalación), o null si no se sabe. */
export function inicioServicio(c: ContratoPermanencia): string | null {
  const v = c.service_start_date ?? c.fecha_inicio_acordada;
  if (!v) return null;
  const clave = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(clave) ? clave : null;
}

/** Clave YYYY-MM-DD desde la que corre la permanencia (inicio contractual). */
export function inicioPermanencia(c: ContratoPermanencia): string | null {
  return inicioContractual(inicioServicio(c), c.primera_cuota_mes_siguiente);
}

/** Clave YYYY-MM-DD del fin de permanencia, o null si no aplica. */
export function finPermanencia(c: ContratoPermanencia): string | null {
  if (!c.permanence_months || c.permanence_months <= 0) return null;
  const inicio = inicioPermanencia(c);
  if (!inicio) return null;
  return sumarMesesClave(inicio, c.permanence_months);
}

/** Días que faltan (hoy → fin). Negativo si ya pasó; null si no aplica. */
export function diasHastaFinPermanencia(c: ContratoPermanencia, hoy: string): number | null {
  if (c.status !== "active") return null;
  const fin = finPermanencia(c);
  return fin ? diferenciaDiasClave(hoy, fin) : null;
}

/** ¿Toca avisar hoy? Entre 0 y 30 días para el fin (incluidos). */
export function tocaAvisoFinPermanencia(c: ContratoPermanencia, hoy: string): boolean {
  const dias = diasHastaFinPermanencia(c, hoy);
  return dias !== null && dias >= 0 && dias <= DIAS_AVISO_FIN_PERMANENCIA;
}

export function fechaLegible(clave: string): string {
  return clave.split("-").reverse().join("/");
}
