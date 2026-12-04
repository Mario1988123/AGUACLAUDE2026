import { describe, expect, it } from "vitest";
import { filtroOrBusqueda, limpiarBusqueda, ordenarResultados } from "./buscar-productos-logica";

describe("limpiarBusqueda", () => {
  it("quita comodines y caracteres que rompen el filtro or de PostgREST", () => {
    expect(limpiarBusqueda("  ósmosis, (5%)_*  ")).toBe("ósmosis 5");
    expect(limpiarBusqueda(null)).toBe("");
  });
});

describe("filtroOrBusqueda", () => {
  it("busca en nombre, referencias y los dos códigos de barras", () => {
    const f = filtroOrBusqueda("ro 5");
    expect(f).toContain("name.ilike.%ro%5%");
    expect(f).toContain("internal_reference.ilike.");
    expect(f).toContain("supplier_reference.ilike.");
    expect(f).toContain("barcode.ilike.");
    expect(f).toContain("barcode_ean13.ilike.");
  });
});

describe("ordenarResultados", () => {
  it("pone primero la referencia exacta y luego lo que empieza igual", () => {
    const filas = [
      { nombre: "Filtro Ro", referencia: null, codigoBarras: null },
      { nombre: "Ro Compact", referencia: null, codigoBarras: null },
      { nombre: "Zeta", referencia: "RO", codigoBarras: null },
    ];
    expect(ordenarResultados(filas, "ro").map((f) => f.nombre)).toEqual(["Zeta", "Ro Compact", "Filtro Ro"]);
  });
});
