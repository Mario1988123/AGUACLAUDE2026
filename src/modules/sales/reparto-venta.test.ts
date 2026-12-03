import { describe, expect, it } from "vitest";
import { importesPorRegistroVenta, repartirEnPartes } from "./reparto-venta";

describe("M2 · reparto de la venta por líneas", () => {
  it("la suma de las partes es el total exacto", () => {
    expect(repartirEnPartes(1000, 3)).toEqual([334, 333, 333]);
    expect(repartirEnPartes(1000, 3).reduce((a, b) => a + b, 0)).toBe(1000);
    expect(repartirEnPartes(5, 1)).toEqual([5]);
    expect(repartirEnPartes(null, 2)).toEqual([0, 0]);
  });
  it("la cuota mensual ya no se multiplica por el número de líneas", () => {
    const r = importesPorRegistroVenta(3290, 3290, 2);
    expect(r.reduce((s, x) => s + (x.monthly_cents ?? 0), 0)).toBe(3290);
    expect(r.reduce((s, x) => s + x.total_cents, 0)).toBe(3290);
  });
  it("contado sin cuota: monthly_cents queda null", () => {
    expect(importesPorRegistroVenta(150000, null, 2)).toEqual([
      { total_cents: 75000, monthly_cents: null },
      { total_cents: 75000, monthly_cents: null },
    ]);
  });
  it("sin líneas, un solo registro con todo", () => {
    expect(importesPorRegistroVenta(9900, 9900, 0)).toEqual([{ total_cents: 9900, monthly_cents: 9900 }]);
  });
});
