import { describe, expect, it } from "vitest";
import { almacenesPrueba, textoAvisoStockPrueba } from "./stock-prueba";

describe("de qué almacén sale una prueba gratuita (I3)", () => {
  it("con furgoneta: la furgoneta y, de respaldo, el principal", () => {
    expect(almacenesPrueba({ furgonetaId: "f", mainId: "m" })).toEqual({ principalId: "f", respaldoId: "m" });
  });
  it("sin furgoneta: el principal, sin respaldo", () => {
    expect(almacenesPrueba({ furgonetaId: null, mainId: "m" })).toEqual({ principalId: "m", respaldoId: null });
  });
  it("sin nada: null", () => {
    expect(almacenesPrueba({ furgonetaId: null, mainId: null })).toEqual({ principalId: null, respaldoId: null });
  });
  it("el aviso dice qué ha pasado", () => {
    expect(textoAvisoStockPrueba({ faltas: 0, errores: 0, sinAlmacen: true, ambiguas: false })).toContain("No hay furgoneta");
    expect(textoAvisoStockPrueba({ faltas: 2, errores: 1, sinAlmacen: false, ambiguas: true })).toMatch(
      /2 equipos.*varias variantes.*Falló/,
    );
  });
});
