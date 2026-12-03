import { describe, expect, it } from "vitest";
import { stockConVariantes, varianteUnicaConStock, variantesAmbiguas } from "./stock-variantes";

describe("stock de la gama en sus variantes (I4)", () => {
  it("una sola variante con stock: es la que cuenta", () => {
    expect(varianteUnicaConStock([{ id: "a", hay: 0 }, { id: "b", hay: 10 }])).toEqual({ id: "b", hay: 10 });
  });
  it("varias variantes con stock: no se adivina", () => {
    const v = [{ id: "a", hay: 1 }, { id: "b", hay: 1 }];
    expect(varianteUnicaConStock(v)).toBeNull();
    expect(variantesAmbiguas(v)).toBe(true);
  });
  it("sin variantes con stock: nada", () => {
    expect(varianteUnicaConStock([{ id: "a", hay: 0 }])).toBeNull();
    expect(variantesAmbiguas([])).toBe(false);
  });
  it("Basic S Compact: 0 en la gama y 10 en COMPACT → 10", () => {
    const r = stockConVariantes({ gama: 0, compact: 10 }, { gama: ["compact", "fiord"] }, ["gama"]);
    expect(r).toEqual({ gama: 10 });
  });
  it("suma lo de la gama y su única variante; con varias, solo la gama", () => {
    expect(stockConVariantes({ g: 2, v1: 3 }, { g: ["v1"] }, ["g"])).toEqual({ g: 5 });
    expect(stockConVariantes({ g: 1, v1: 3, v2: 1 }, { g: ["v1", "v2"] }, ["g"])).toEqual({ g: 1 });
  });
  it("producto sin variantes: su stock tal cual", () => {
    expect(stockConVariantes({ x: 4 }, {}, ["x", "y"])).toEqual({ x: 4, y: 0 });
  });
});
