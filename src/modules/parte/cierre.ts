/**
 * Reglas puras del cierre y de la firma del parte nuevo (fases 5 y 6). Sin
 * BD ni React, para poder probarlas.
 */
import { MESES_MANT_INDEFINIDO } from "@/modules/mant-por-maquina/logica";

/** Las mismas opciones que la ventana de periodicidad del parte clásico. */
export const PERIODICIDADES = [3, 4, 6, 8, 12, 18, 24];

export type MantElegido = { periodicidad: number; meses: string };

/**
 * Error de los dos campos del contrato de siempre, con las mismas reglas que
 * `updateContractMaintenanceScheduleAction` (1–240 meses, o 600 = «indefinido», y no menos que la
 * periodicidad). null = vale.
 */
export function errorMantenimiento(m: MantElegido): string | null {
  const meses = Number(m.meses);
  if (!m.meses.trim() || !Number.isFinite(meses) || meses < 1 || (meses > 240 && meses !== MESES_MANT_INDEFINIDO)) return "los meses cubiertos (de 1 a 240)";
  if (meses < m.periodicidad) return "los meses cubiertos no pueden ser menos que la periodicidad";
  return null;
}

/** «Conforme con la instalación de 2 equipos en Calle X.» (sección 5.7). */
export function fraseConformidad(equipos: number, direccion: string | null): string {
  const que = equipos === 1 ? "1 equipo" : equipos > 1 ? `${equipos} equipos` : null;
  return `Conforme con la instalación${que ? ` de ${que}` : ""}${direccion ? ` en ${direccion}` : ""}.`;
}
