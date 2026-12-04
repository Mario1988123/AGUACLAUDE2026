import { describe, expect, it } from "vitest";
import {
  calcularEmbudo,
  claveOrigen,
  filasOrdenadas,
  limitesIso,
  normalizarPeriodo,
  tasa,
  textoTasa,
  type LeadEmbudo,
} from "./logica";

const lead = (id: string, extra: Partial<LeadEmbudo> = {}): LeadEmbudo => ({
  id,
  origen: "std:door_to_door",
  comercial: "ana",
  clienteId: null,
  convertido: false,
  ...extra,
});

describe("calcularEmbudo", () => {
  it("cuenta cada lead una vez por etapa y ata pruebas y propuestas por lead o por cliente", () => {
    const r = calcularEmbudo(
      [
        lead("l1", { clienteId: "c1", convertido: true }),
        lead("l2", { origen: "propio:carrefour", comercial: "luis" }),
        lead("l3", { comercial: null }),
        lead("l4", { clienteId: "c4", convertido: true, origen: "std:referral" }),
      ],
      [
        { lead_id: "l1", customer_id: null, aceptada: false },
        { lead_id: null, customer_id: "c1", aceptada: true }, // segunda prueba del mismo lead
        { lead_id: "l2", customer_id: null, aceptada: false },
        { lead_id: "otro", customer_id: null, aceptada: true }, // de un lead fuera del periodo
      ],
      [
        { lead_id: "l1", customer_id: null },
        { lead_id: null, customer_id: "c4" },
      ],
      [
        { customer_id: "c1", firmado: true },
        { customer_id: "c4", firmado: false },
      ],
    );
    expect(r.total).toEqual({ leads: 4, pruebas: 2, seLaQueda: 1, propuestas: 2, clientes: 2, contratos: 1 });
    expect(r.porOrigen.get("std:door_to_door")).toEqual({
      leads: 2,
      pruebas: 1,
      seLaQueda: 1,
      propuestas: 1,
      clientes: 1,
      contratos: 1,
    });
    expect(r.porOrigen.get("propio:carrefour")?.pruebas).toBe(1);
    expect(r.porComercial.get(null)?.leads).toBe(1);
    expect(r.porComercial.get("ana")?.leads).toBe(2);
  });

  it("sin leads, todo a cero", () => {
    const r = calcularEmbudo([], [], [], []);
    expect(r.total.leads).toBe(0);
    expect(r.porOrigen.size).toBe(0);
  });
});

describe("tasas", () => {
  it("no inventa un 0 % sin denominador", () => {
    expect(tasa(1, 0)).toBeNull();
    expect(textoTasa(0, 0)).toBe("—");
    expect(textoTasa(19, 30)).toBe("63 %");
  });
});

describe("claveOrigen", () => {
  it("el origen propio manda sobre el estándar", () => {
    expect(claveOrigen("other", "abc")).toBe("propio:abc");
    expect(claveOrigen("web", null)).toBe("std:web");
    expect(claveOrigen(null, null)).toBe("std:other");
  });
});

describe("periodo", () => {
  const ahora = new Date("2026-12-04T10:00:00Z");
  it("por defecto, los últimos 90 días hasta hoy", () => {
    expect(normalizarPeriodo({}, ahora)).toEqual({ desde: "2026-09-06", hasta: "2026-12-04" });
  });
  it("gira fechas al revés e ignora basura", () => {
    expect(normalizarPeriodo({ desde: "2026-12-01", hasta: "2026-11-01" }, ahora)).toEqual({
      desde: "2026-11-01",
      hasta: "2026-12-01",
    });
    expect(normalizarPeriodo({ desde: "ayer", hasta: "2026-11-30" }, ahora).hasta).toBe("2026-11-30");
  });
  it("limitesIso usa medianoche de Madrid (invierno +1, verano +2)", () => {
    expect(limitesIso({ desde: "2026-12-01", hasta: "2026-12-31" })).toEqual({
      desdeIso: "2026-11-30T23:00:00.000Z",
      hastaIso: "2026-12-31T23:00:00.000Z",
    });
    expect(limitesIso({ desde: "2026-07-01", hasta: "2026-07-01" }).desdeIso).toBe("2026-06-30T22:00:00.000Z");
  });
});

describe("filasOrdenadas", () => {
  it("ordena por leads y luego por nombre", () => {
    const m = new Map([
      ["b", { leads: 1, pruebas: 0, seLaQueda: 0, propuestas: 0, clientes: 0, contratos: 0 }],
      ["a", { leads: 1, pruebas: 0, seLaQueda: 0, propuestas: 0, clientes: 0, contratos: 0 }],
      ["c", { leads: 5, pruebas: 0, seLaQueda: 0, propuestas: 0, clientes: 0, contratos: 0 }],
    ]);
    expect(filasOrdenadas(m, (k) => k.toUpperCase()).map((f) => f.clave)).toEqual(["c", "a", "b"]);
  });
});
