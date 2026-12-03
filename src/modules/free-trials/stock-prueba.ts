/**
 * Regla pura del stock de una prueba gratuita (Superauditoría 2026-12-03, I3).
 * La usa `stock-prueba-servidor.ts` (descuento) y el parte nuevo (línea
 * «de dónde sale»).
 */

/**
 * De qué almacén sale: la furgoneta del técnico y, de respaldo, el almacén
 * principal. Sin furgoneta, solo el principal.
 */
export function almacenesPrueba(o: { furgonetaId: string | null; mainId: string | null }): {
  principalId: string | null;
  respaldoId: string | null;
} {
  if (o.furgonetaId) {
    return { principalId: o.furgonetaId, respaldoId: o.mainId && o.mainId !== o.furgonetaId ? o.mainId : null };
  }
  return { principalId: o.mainId, respaldoId: null };
}

export function textoAvisoStockPrueba(o: {
  faltas: number;
  errores: number;
  sinAlmacen: boolean;
  ambiguas: boolean;
}): string {
  if (o.sinAlmacen) return "No hay furgoneta ni almacén principal del que descontar los equipos. Revisa el inventario.";
  const partes: string[] = [];
  if (o.faltas > 0) {
    partes.push(
      `Ni la furgoneta ni el almacén principal tenían stock de ${o.faltas === 1 ? "1 equipo" : `${o.faltas} equipos`}.`,
    );
  }
  if (o.ambiguas) partes.push("Hay varias variantes con stock: indica de cuál salió.");
  if (o.errores > 0) partes.push("Falló el descuento de stock; mira el evento de la prueba.");
  partes.push("Revisa el inventario.");
  return partes.join(" ");
}
