/**
 * Textos de las entradas al parte nuevo por tipo de instalación (fases 7, 9
 * y 11; Regla del Verbo). Función pura: la usa `entradas-servidor.ts`.
 *
 * - Instalación normal: «Empezar», «Seguir · paso 4 Cobro» o «Reanudar»,
 *   igual que en la fase 7 (mismo texto en la ficha: «Empezar el parte»).
 * - Retirada: «Empezar retirada» o «Seguir la retirada». El paso de una
 *   retirada en curso depende de lo que hay en el dispositivo (estado del
 *   equipo y destino), así que no se promete un número de paso.
 * - Prueba gratuita: «Instalar la prueba», solo si la prueba sigue sin
 *   instalar (borrador o agendada) y quien mira puede instalarla.
 */

import { verboEntrada } from "./estado";

export type TextosEntrada = {
  /** Botón de Mi día. */
  verbo: string;
  /** Título del acceso de la ficha. */
  titulo: string;
  detalle: string;
  /** Nombre accesible del bloque de la ficha. */
  etiqueta: string;
};

export function textosEntrada(e: {
  kind: string | null;
  status: string;
  /** Paso calculado (solo instalación normal en curso). */
  paso: number | null;
  /** Prueba gratuita: estado de la prueba y si quien mira puede instalarla. */
  prueba?: { estado: string; puedeInstalar: boolean } | null;
}): TextosEntrada | null {
  const kind = e.kind ?? "normal";
  if (kind === "normal") {
    if (!["scheduled", "in_progress", "paused"].includes(e.status)) return null;
    const verbo = verboEntrada(e.status, e.paso);
    if (!verbo) return null;
    return {
      verbo,
      titulo: verbo === "Empezar" ? "Empezar el parte" : verbo,
      detalle: "Parte paso a paso. El parte clásico sigue abajo.",
      etiqueta: "Parte de instalación",
    };
  }
  if (kind === "uninstall") {
    if (e.status === "scheduled") {
      return {
        verbo: "Empezar retirada",
        titulo: "Empezar la retirada",
        detalle: "Retirada paso a paso. El parte clásico sigue abajo.",
        etiqueta: "Parte de retirada",
      };
    }
    if (e.status === "in_progress") {
      return {
        verbo: "Seguir la retirada",
        titulo: "Seguir la retirada",
        detalle: "Retirada paso a paso. El parte clásico sigue abajo.",
        etiqueta: "Parte de retirada",
      };
    }
    return null;
  }
  if (kind === "free_trial") {
    if (e.status !== "scheduled") return null;
    if (!e.prueba || !e.prueba.puedeInstalar) return null;
    if (e.prueba.estado !== "draft" && e.prueba.estado !== "scheduled") return null;
    return {
      verbo: "Instalar la prueba",
      titulo: "Instalar la prueba",
      detalle: "Firma e instalación paso a paso. La ficha de la prueba sigue abajo.",
      etiqueta: "Prueba gratuita",
    };
  }
  return null;
}

/**
 * Mantenimiento (fase 10): solo los estados en los que el clásico deja
 * trabajar (`scheduled` → «Iniciar», `in_progress` → cierre). En curso no se
 * promete un número de paso: depende de lo que hay en el dispositivo.
 */
export function textosEntradaMant(status: string): TextosEntrada | null {
  const detalle = "Mantenimiento paso a paso. La ficha clásica sigue abajo.";
  if (status === "scheduled") {
    return { verbo: "Empezar mantenimiento", titulo: "Empezar el mantenimiento", detalle, etiqueta: "Parte de mantenimiento" };
  }
  if (status === "in_progress") {
    return { verbo: "Seguir el mantenimiento", titulo: "Seguir el mantenimiento", detalle, etiqueta: "Parte de mantenimiento" };
  }
  return null;
}
