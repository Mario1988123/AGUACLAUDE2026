import { describe, expect, it } from "vitest";
import { estadoDePaso, pasoDesdeUrl, PASOS_CONTRATO } from "./tipos";

describe("pasoDesdeUrl", () => {
  it("lee números válidos", () => {
    expect(pasoDesdeUrl("3", 5)).toBe(3);
  });
  it("vacío, raro o menor que 1 → 1", () => {
    for (const v of [null, undefined, "", "x", "0", "-2"]) expect(pasoDesdeUrl(v, 5)).toBe(1);
  });
  it("no pasa del último", () => {
    expect(pasoDesdeUrl("9", PASOS_CONTRATO.length)).toBe(5);
  });
});

describe("estadoDePaso", () => {
  it("actual manda sobre hecho", () => {
    expect(estadoDePaso(2, 2, new Set([2]))).toBe("actual");
    expect(estadoDePaso(1, 2, new Set([1]))).toBe("hecho");
    expect(estadoDePaso(3, 2, new Set([1]))).toBe("pendiente");
  });
});
