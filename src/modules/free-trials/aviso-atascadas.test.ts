import { describe, expect, it } from "vitest";
import { textoAvisoAtascadas, tocaAvisarAtascadas } from "./aviso-atascadas";

const ahora = new Date("2026-12-04T07:05:00Z");
const haceDias = (d: number) => new Date(ahora.getTime() - d * 86_400_000).toISOString();

describe("tocaAvisarAtascadas", () => {
  it("con cero no avisa nunca", () => {
    expect(tocaAvisarAtascadas(0, null, ahora)).toBe(false);
  });
  it("primer aviso: sí", () => {
    expect(tocaAvisarAtascadas(45, null, ahora)).toBe(true);
  });
  it("mismo número: no hasta que pasa una semana", () => {
    expect(tocaAvisarAtascadas(45, { numero: 45, fecha: haceDias(1) }, ahora)).toBe(false);
    expect(tocaAvisarAtascadas(45, { numero: 45, fecha: haceDias(6) }, ahora)).toBe(false);
    expect(tocaAvisarAtascadas(45, { numero: 45, fecha: haceDias(7) }, ahora)).toBe(true);
  });
  it("cambia el número: avisa al día siguiente", () => {
    expect(tocaAvisarAtascadas(44, { numero: 45, fecha: haceDias(1) }, ahora)).toBe(true);
    expect(tocaAvisarAtascadas(46, { numero: 45, fecha: haceDias(1) }, ahora)).toBe(true);
  });
});

describe("textoAvisoAtascadas", () => {
  it("singular, plural y cambio", () => {
    expect(textoAvisoAtascadas(1, null).title).toBe("1 prueba gratuita atascada");
    expect(textoAvisoAtascadas(45, null).title).toBe("45 pruebas gratuitas atascadas");
    expect(textoAvisoAtascadas(40, 45).body).toContain("antes 45, han bajado");
    expect(textoAvisoAtascadas(45, 45).body).not.toContain("antes");
  });
});
