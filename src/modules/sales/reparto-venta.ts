/**
 * Reparto PURO de los importes de un contrato entre sus registros de venta
 * (uno por línea). M2 (superauditoría 2026-12-03): la cuota mensual ENTERA se
 * copiaba en cada línea y «Cuota mensual» de /ventas salía multiplicada por
 * el número de líneas; el total se repartía con `Math.round(total / n)`, que
 * podía no sumar el total exacto.
 *
 * [decide] Reparto a partes iguales con el resto en céntimos a las primeras
 * líneas: la suma por contrato es EXACTA. No se pondera por el precio de cada
 * línea porque `contract_items.unit_price_cents` no tiene la misma unidad en
 * todos los contratos (en producción hay alquileres con cuota 32,90 € y línea
 * a 890,00 €).
 */
export function repartirEnPartes(totalCents: number | null | undefined, partes: number): number[] {
  const n = Math.max(1, Math.floor(partes));
  const total = Math.trunc(totalCents ?? 0);
  const signo = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / n);
  const resto = abs - base * n;
  return Array.from({ length: n }, (_, i) => signo * (base + (i < resto ? 1 : 0)));
}

/** Total y cuota de cada registro de venta (uno por línea; 1 si no hay líneas). */
export function importesPorRegistroVenta(
  totalCents: number | null | undefined,
  monthlyCents: number | null | undefined,
  lineas: number,
): Array<{ total_cents: number; monthly_cents: number | null }> {
  const n = Math.max(1, lineas);
  const totales = repartirEnPartes(totalCents, n);
  const cuotas = monthlyCents == null ? null : repartirEnPartes(monthlyCents, n);
  return totales.map((t, i) => ({ total_cents: t, monthly_cents: cuotas ? cuotas[i]! : null }));
}
