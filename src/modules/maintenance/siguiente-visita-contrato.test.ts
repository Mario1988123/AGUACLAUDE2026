import { describe, expect, it } from "vitest";
import { decidirVisitaContratoP2D, type DatosContratoP2D } from "./siguiente-visita-contrato";

const AHORA = new Date("2026-12-03T21:00:00Z");

const base: DatosContratoP2D = {
  periodicidadMeses: 12,
  mesesIncluidos: 48,
  duracionMeses: 48,
  inicioServicio: "2026-01-15",
  clienteActivo: true,
  visitasVivas: 0,
  visitasConsumidas: 0,
  ultimaConsumida: null,
};

describe("decidirVisitaContratoP2D (I4)", () => {
  it("alquiler 12 meses con revisión anual: 0 visitas, no crea nada", () => {
    expect(
      decidirVisitaContratoP2D({ ...base, mesesIncluidos: 12, duracionMeses: 12 }, AHORA),
    ).toEqual({ crear: false, motivo: "cobertura_agotada" });
  });

  it("48 meses cada 12: tras la 3.ª visita ya no crea (no hay 4.ª)", () => {
    expect(
      decidirVisitaContratoP2D(
        { ...base, visitasConsumidas: 3, ultimaConsumida: "2029-01-15T10:00:00Z" },
        AHORA,
      ),
    ).toEqual({ crear: false, motivo: "cobertura_agotada" });
  });

  it("48 meses cada 12 sin ninguna hecha: la primera a inicio + 12 meses, 09:00 Madrid", () => {
    const r = decidirVisitaContratoP2D({ ...base, inicioServicio: "2026-06-30" }, AHORA);
    expect(r).toEqual({ crear: true, fecha: new Date("2027-06-30T07:00:00.000Z") });
  });

  it("siguiente = última hecha + periodicidad del contrato (no 6 meses fijos)", () => {
    const r = decidirVisitaContratoP2D(
      { ...base, visitasConsumidas: 1, ultimaConsumida: "2026-11-20T15:00:00Z" },
      AHORA,
    );
    expect(r).toEqual({ crear: true, fecha: new Date("2027-11-20T08:00:00.000Z") });
  });

  it("fecha teórica pasada: a 14 días de hoy", () => {
    const r = decidirVisitaContratoP2D({ ...base, inicioServicio: "2025-01-10" }, AHORA);
    // inicio + 12 = 2026-01-10 (pasado) → hoy (03-12 Madrid) + 14 = 17-12.
    expect(r).toEqual({ crear: true, fecha: new Date("2026-12-17T08:00:00.000Z") });
  });

  it("no crea en o después del fin de la cobertura", () => {
    // 36 meses cada 12 → 2 visitas; la 1.ª se retrasó y +12 cae tras el fin.
    expect(
      decidirVisitaContratoP2D(
        {
          ...base,
          mesesIncluidos: 36,
          inicioServicio: "2025-12-01",
          visitasConsumidas: 1,
          ultimaConsumida: "2027-12-15T09:00:00Z",
        },
        AHORA,
      ),
    ).toEqual({ crear: false, motivo: "fuera_de_cobertura" });
  });

  it("sin periodicidad en el contrato: no crea", () => {
    expect(decidirVisitaContratoP2D({ ...base, periodicidadMeses: null }, AHORA)).toEqual({
      crear: false,
      motivo: "sin_periodicidad",
    });
  });

  it("visita viva aunque esté vencida: no duplica", () => {
    expect(decidirVisitaContratoP2D({ ...base, visitasVivas: 1 }, AHORA)).toEqual({
      crear: false,
      motivo: "ya_hay_visita",
    });
  });

  it("cliente de baja o sin inicio de servicio: no crea", () => {
    expect(decidirVisitaContratoP2D({ ...base, clienteActivo: false }, AHORA)).toEqual({
      crear: false,
      motivo: "cliente_inactivo",
    });
    expect(decidirVisitaContratoP2D({ ...base, inicioServicio: null }, AHORA)).toEqual({
      crear: false,
      motivo: "sin_inicio",
    });
  });

  it("meses: incluidos > duración > 12", () => {
    // Sin meses incluidos ni duración → 12 meses cada 6 → 1 visita.
    const r = decidirVisitaContratoP2D(
      {
        ...base,
        periodicidadMeses: 6,
        mesesIncluidos: null,
        duracionMeses: null,
        inicioServicio: "2026-10-01",
      },
      AHORA,
    );
    expect(r).toEqual({ crear: true, fecha: new Date("2027-04-01T07:00:00.000Z") });
  });
});
