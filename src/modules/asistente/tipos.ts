/** Tipos del armazón del asistente AS (fase 1). Solo presentación. */

export type PasoAsistente = {
  id: number;
  etiqueta: string;
};

export type EstadoPaso = "hecho" | "actual" | "pendiente";

/** Lo que falta para poder cerrar, con las palabras del campo (Regla de la Matriz). */
export type FaltaItem = {
  clave: string;
  texto: string;
  hecho: boolean;
};

export type ModoAlta = "contrato" | "prueba";

/** Pasos del recorrido único (sección 17.8 / 18 del diseño). */
export const PASOS_CONTRATO: PasoAsistente[] = [
  { id: 1, etiqueta: "Datos" },
  { id: 2, etiqueta: "Tarifas" },
  { id: 3, etiqueta: "Datos de pago" },
  { id: 4, etiqueta: "Resumen y firma" },
  { id: 5, etiqueta: "Pago inicial" },
];

/**
 * Prueba desde el alta directa (aún sin cliente): primero «Datos» y, al
 * guardarlo, sigue en /asistente/prueba con los pasos de
 * `PASOS_PRUEBA_RECORRIDO` (paso-prueba.ts).
 */
export const PASOS_PRUEBA: PasoAsistente[] = [
  { id: 1, etiqueta: "Datos" },
  { id: 2, etiqueta: "Dónde" },
  { id: 3, etiqueta: "Equipos" },
  { id: 4, etiqueta: "Cuándo puede" },
  { id: 5, etiqueta: "Resumen" },
];

/** Paso válido a partir de lo que venga en la URL. */
export function pasoDesdeUrl(valor: string | null | undefined, total: number): number {
  const n = Number.parseInt(valor ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, Math.max(1, total));
}

export function estadoDePaso(id: number, actual: number, hechos: ReadonlySet<number>): EstadoPaso {
  if (id === actual) return "actual";
  return hechos.has(id) ? "hecho" : "pendiente";
}
