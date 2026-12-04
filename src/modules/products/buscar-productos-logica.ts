/**
 * Piezas puras del buscador de productos en servidor (C3, 2026-12-04).
 */

export const LIMITE_BUSQUEDA = 20;
export const MIN_CARACTERES = 2;

/**
 * Limpia el texto para meterlo en un filtro `or(...)` de PostgREST: fuera los
 * comodines (% _ *) y los caracteres que rompen la sintaxis del filtro
 * (comas, paréntesis, comillas, barras). Espacios repetidos a uno.
 */
export function limpiarBusqueda(texto: unknown): string {
  if (typeof texto !== "string") return "";
  return texto
    .replace(/[%_*,()"'\\:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** Filtro `or` sobre nombre, referencias y los dos códigos de barras. */
export function filtroOrBusqueda(limpio: string): string {
  const patron = `%${limpio.replace(/ /g, "%")}%`;
  return [
    `name.ilike.${patron}`,
    `internal_reference.ilike.${patron}`,
    `supplier_reference.ilike.${patron}`,
    `barcode.ilike.${patron}`,
    `barcode_ean13.ilike.${patron}`,
  ].join(",");
}

/** Pone primero lo que empieza igual (nombre o referencia), luego el resto. */
export function ordenarResultados<T extends { nombre: string; referencia: string | null; codigoBarras: string | null }>(
  filas: T[],
  limpio: string,
): T[] {
  const q = limpio.toLocaleLowerCase("es");
  const puntos = (f: T) => {
    const ref = (f.referencia ?? "").toLocaleLowerCase("es");
    const cb = (f.codigoBarras ?? "").toLocaleLowerCase("es");
    if (ref === q || cb === q) return 0;
    if (f.nombre.toLocaleLowerCase("es").startsWith(q) || ref.startsWith(q)) return 1;
    return 2;
  };
  return [...filas].sort((a, b) => puntos(a) - puntos(b) || a.nombre.localeCompare(b.nombre, "es"));
}
