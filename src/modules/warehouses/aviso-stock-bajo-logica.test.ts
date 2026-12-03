import { describe, expect, it } from "vitest";
import {
  esStockBajo,
  planAvisosStockBajo,
  totalesPorProducto,
  type ProductoStock,
} from "./aviso-stock-bajo-logica";

describe("esStockBajo (I7)", () => {
  it("sin mínimo (0, nulo, negativo) nunca avisa", () => {
    expect(esStockBajo(0, 0)).toBe(false);
    expect(esStockBajo(0, null)).toBe(false);
    expect(esStockBajo(-3, undefined)).toBe(false);
    expect(esStockBajo(0, -1)).toBe(false);
  });
  it("estricto: en el mínimo no avisa, por debajo sí", () => {
    expect(esStockBajo(10, 10)).toBe(false);
    expect(esStockBajo(9, 10)).toBe(true);
    expect(esStockBajo(0, 1)).toBe(true);
  });
});

const prod = (p: Partial<ProductoStock> & { id: string }): ProductoStock => ({
  company_id: "emp-1",
  name: `Producto ${p.id}`,
  stock_min: 5,
  aviso_stock_bajo_at: null,
  ...p,
});

describe("planAvisosStockBajo (I7)", () => {
  it("avisa una vez y marca; si ya está marcado y sigue bajo, no repite", () => {
    const plan = planAvisosStockBajo(
      [prod({ id: "a" }), prod({ id: "b", aviso_stock_bajo_at: "2026-12-01T22:00:00Z" })],
      new Map([
        ["a", 2],
        ["b", 1],
      ]),
      new Set(),
    );
    expect(plan.avisar.map((x) => x.product_id)).toEqual(["a"]);
    expect(plan.avisar[0]).toMatchObject({ quantity: 2, stock_min: 5, name: "Producto a" });
    expect(plan.marcar).toEqual(["a"]);
    expect(plan.limpiar).toEqual([]);
  });

  it("repuesto: limpia la marca para que el próximo bajón vuelva a avisar", () => {
    const plan = planAvisosStockBajo(
      [prod({ id: "a", aviso_stock_bajo_at: "2026-12-01T22:00:00Z" })],
      new Map([["a", 5]]),
      new Set(),
    );
    expect(plan).toEqual({ avisar: [], marcar: [], limpiar: ["a"] });
  });

  it("mínimo 0 con existencias 0 (el ruido «0/0»): nada", () => {
    const plan = planAvisosStockBajo([prod({ id: "a", stock_min: 0 })], new Map(), new Set());
    expect(plan).toEqual({ avisar: [], marcar: [], limpiar: [] });
  });

  it("sin filas de stock cuenta como 0", () => {
    const plan = planAvisosStockBajo([prod({ id: "a" })], new Map(), new Set());
    expect(plan.avisar[0]?.quantity).toBe(0);
  });

  it("empresa con avisos apagados: ni avisa ni marca, pero sí limpia", () => {
    const plan = planAvisosStockBajo(
      [
        prod({ id: "a", company_id: "off" }),
        prod({ id: "b", company_id: "off", aviso_stock_bajo_at: "2026-12-01T22:00:00Z" }),
      ],
      new Map([
        ["a", 0],
        ["b", 50],
      ]),
      new Set(["off"]),
    );
    expect(plan).toEqual({ avisar: [], marcar: [], limpiar: ["b"] });
  });

  it("columna aún sin migrar (undefined): se comporta como sin marca", () => {
    const p = prod({ id: "a" });
    delete p.aviso_stock_bajo_at;
    const plan = planAvisosStockBajo([p], new Map([["a", 1]]), new Set());
    expect(plan.marcar).toEqual(["a"]);
  });
});

describe("totalesPorProducto", () => {
  it("suma por producto y trata nulos como 0", () => {
    const m = totalesPorProducto([
      { product_id: "a", quantity: 3 },
      { product_id: "a", quantity: 4 },
      { product_id: "b", quantity: null },
    ]);
    expect(m.get("a")).toBe(7);
    expect(m.get("b")).toBe(0);
  });
});
