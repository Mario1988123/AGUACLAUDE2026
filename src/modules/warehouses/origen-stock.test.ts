import { describe, expect, it } from "vitest";
import { agruparPorProducto, almacenPrincipal, faltasEnPrincipal, origenesValidos } from "./origen-stock";

describe("stock de la instalación · sale de la furgoneta del técnico", () => {
  it("manda el almacén puesto a mano; si no, su furgoneta", () => {
    expect(almacenPrincipal({ sourceWarehouseId: "alm", furgonetaTecnicoId: "van" })).toBe("alm");
    expect(almacenPrincipal({ sourceWarehouseId: null, furgonetaTecnicoId: "van" })).toBe("van");
    expect(almacenPrincipal({ sourceWarehouseId: null, furgonetaTecnicoId: null })).toBeNull();
  });
  it("agrupa líneas repetidas", () => {
    expect(
      agruparPorProducto([
        { product_id: "a", quantity: 1 },
        { product_id: "a", quantity: 2 },
        { product_id: "b", quantity: 0 },
      ]),
    ).toEqual([{ product_id: "a", quantity: 3 }]);
  });
  it("faltas: lo que la furgoneta no cubre", () => {
    expect(
      faltasEnPrincipal(
        [
          { product_id: "a", quantity: 2 },
          { product_id: "b", quantity: 1 },
        ],
        { a: 1, b: 5 },
      ),
    ).toEqual([{ product_id: "a", necesita: 2, hay: 1, falta: 1 }]);
    expect(faltasEnPrincipal([{ product_id: "c", quantity: 1 }], {})).toEqual([
      { product_id: "c", necesita: 1, hay: 0, falta: 1 },
    ]);
  });
  it("origen elegido: ni el propio principal ni almacenes ajenos", () => {
    const m = origenesValidos(
      [
        { product_id: "a", warehouse_id: "van" },
        { product_id: "b", warehouse_id: "alm" },
        { product_id: "c", warehouse_id: "otra-empresa" },
      ],
      "van",
      new Set(["van", "alm"]),
    );
    expect(Array.from(m)).toEqual([["b", "alm"]]);
  });
});
