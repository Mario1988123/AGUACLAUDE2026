/**
 * Siguiente visita al cerrar un mantenimiento de un equipo SIN contrato
 * (superauditoría 2026-12-03, C1). Lógica pura, sin BD, para poder probarla.
 *
 * Por qué: la serie de un equipo sin contrato se generaba una sola vez (al
 * importar o dar de alta el equipo) y nada la mantenía viva. Al cerrar la
 * revisión anual, el equipo se quedaba sin siguiente visita (16 equipos de
 * Infinity en noviembre y diciembre).
 *
 * Reglas (decididas con Mario, versión prudente):
 *  - Solo encadena la revisión periódica: kind `contracted`. Una visita extra o
 *    puntual (`one_off`) o de garantía (`warranty`) NO genera la siguiente.
 *  - Solo equipos SIN contrato: si la visita cuelga de un contrato, o el equipo
 *    tiene el mantenimiento en un contrato vivo, manda el motor de contratos.
 *  - Si el equipo ya tiene otra visita viva (pendiente, por confirmar,
 *    confirmada, en curso), no se crea nada.
 *  - Fecha: día del cierre (Madrid) + periodicidad, a las 09:00 de Madrid.
 *  - Periodicidad: la del equipo (`mant_periodicidad_meses`) o 12 meses. No
 *    hay periodicidad por modelo ni por producto en la base de datos.
 */
import { claveDiaMadrid, nueveMadrid, sumarMesesClave } from "@/modules/scheduling/fechas-madrid";

export const PERIODICIDAD_POR_DEFECTO_MESES = 12;

/** Tipos de visita que, al cerrarse, programan la siguiente. */
export const KINDS_QUE_ENCADENAN: ReadonlySet<string> = new Set(["contracted"]);

/** Estados de una visita «viva» (ni cerrada ni cancelada). */
export const ESTADOS_VIVOS = [
  "preprogrammed",
  "needs_callback",
  "scheduled",
  "in_progress",
  "rescheduled",
] as const;

/** Estados de contrato que ya no programan nada. */
const CONTRATO_TERMINADO = new Set(["completed", "cancelled"]);

export function periodicidadSiguiente(equipo: number | null | undefined): number {
  if (typeof equipo === "number" && Number.isFinite(equipo) && equipo > 0 && equipo <= 120) {
    return Math.round(equipo);
  }
  return PERIODICIDAD_POR_DEFECTO_MESES;
}

/** Día del cierre en Madrid + `meses` (sin desbordar), a las 09:00 de Madrid. */
export function fechaSiguienteVisita(cierre: Date, meses: number): Date {
  return nueveMadrid(sumarMesesClave(claveDiaMadrid(cierre), meses));
}

export interface DatosDecision {
  kind: string | null;
  /** contract_id de la visita cerrada. */
  contratoVisita: string | null;
  equipoId: string | null;
  equipoActivo: boolean;
  clienteActivo: boolean;
  /** Horeca: sin mantenimiento propio (lo lleva su ósmosis/UF). */
  sinMantenimientoPropio: boolean;
  /** El equipo tiene el mantenimiento incluido en un contrato (por máquina). */
  mantEnContrato: boolean;
  /** Contrato de la instalación del equipo, si lo hay. */
  contratoEquipo: { status: string | null; maintenance_included: boolean | null } | null;
  /** Nº de visitas vivas del equipo (sin contar la que se acaba de cerrar). */
  visitasVivas: number;
}

export type MotivoNoEncadena =
  | "tipo"
  | "contrato"
  | "sin_equipo"
  | "equipo_inactivo"
  | "cliente_inactivo"
  | "sin_mantenimiento"
  | "ya_hay_visita";

export function decidirSiguienteVisita(
  d: DatosDecision,
): { crear: true } | { crear: false; motivo: MotivoNoEncadena } {
  if (!d.kind || !KINDS_QUE_ENCADENAN.has(d.kind)) return { crear: false, motivo: "tipo" };
  if (d.contratoVisita) return { crear: false, motivo: "contrato" };
  if (!d.equipoId) return { crear: false, motivo: "sin_equipo" };
  if (!d.equipoActivo) return { crear: false, motivo: "equipo_inactivo" };
  if (!d.clienteActivo) return { crear: false, motivo: "cliente_inactivo" };
  if (d.sinMantenimientoPropio) return { crear: false, motivo: "sin_mantenimiento" };
  if (d.mantEnContrato) return { crear: false, motivo: "contrato" };
  if (
    d.contratoEquipo &&
    d.contratoEquipo.maintenance_included === true &&
    !CONTRATO_TERMINADO.has(d.contratoEquipo.status ?? "")
  ) {
    return { crear: false, motivo: "contrato" };
  }
  if (d.visitasVivas > 0) return { crear: false, motivo: "ya_hay_visita" };
  return { crear: true };
}
