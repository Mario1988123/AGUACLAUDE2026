/**
 * Notas que NUNCA se borran (Mario 2026-12-03).
 *
 * Al cerrar un mantenimiento o una instalación, las notas de la oficina se
 * conservan y las del técnico se AÑADEN debajo como historial, con fecha y
 * hora de Madrid y autor. Sin notas nuevas no se toca nada.
 *
 * Funciones puras (sin BD): las usan las acciones del servidor, así que la
 * regla es la misma para el parte clásico y para el nuevo.
 */
import { madridParts } from "./format-date";

export type FirmaNota = {
  /** Instante del cierre. */
  fecha: Date | string;
  /** Nombre de quien escribe (o su correo); null = sin autor. */
  autor?: string | null;
};

const dos = (n: number) => String(n).padStart(2, "0");

/** «[03/12/2026 14:05 · Fernando]» en hora de Madrid. */
export function cabeceraNota(firma: FirmaNota): string {
  const p = madridParts(firma.fecha);
  const autor = (firma.autor ?? "").trim();
  return `[${dos(p.day)}/${dos(p.month)}/${p.year} ${dos(p.hour)}:${dos(p.minute)}${autor ? ` · ${autor}` : ""}]`;
}

/**
 * Notas resultantes al añadir `nuevas` debajo de `previas`.
 * - Sin notas nuevas (vacías o solo espacios): devuelve las previas TAL CUAL.
 * - Sin previas: solo el bloque nuevo (con su cabecera).
 * - Con las dos: previas + línea en blanco + bloque nuevo.
 */
export function anadirNotas(
  previas: string | null | undefined,
  nuevas: string | null | undefined,
  firma: FirmaNota,
): string | null {
  const n = (nuevas ?? "").trim();
  if (!n) return previas ?? null;
  const bloque = `${cabeceraNota(firma)}\n${n}`;
  const p = (previas ?? "").trimEnd();
  return p.trim() ? `${p}\n\n${bloque}` : bloque;
}

/** Autor visible a partir de la sesión: nombre, si no el correo. */
export function autorDeSesion(s: { full_name?: string | null; email?: string | null }): string | null {
  return (s.full_name ?? "").trim() || (s.email ?? "").trim() || null;
}
