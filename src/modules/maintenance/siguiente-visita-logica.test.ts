import { describe, expect, it } from "vitest";
import {
  PERIODICIDAD_POR_DEFECTO_MESES,
  decidirSiguienteVisita,
  fechaSiguienteVisita,
  periodicidadSiguiente,
  type DatosDecision,
} from "./siguiente-visita-logica";

const base: DatosDecision = {
  kind: "contracted",
  contratoVisita: null,
  equipoId: "eq-1",
  equipoActivo: true,
  clienteActivo: true,
  sinMantenimientoPropio: false,
  mantEnContrato: false,
  contratoEquipo: null,
  visitasVivas: 0,
};

describe("periodicidadSiguiente", () => {
  it("usa la del equipo si es válida", () => {
    expect(periodicidadSiguiente(6)).toBe(6);
    expect(periodicidadSiguiente(24)).toBe(24);
  });
  it("sin periodicidad o absurda → 12 meses", () => {
    expect(PERIODICIDAD_POR_DEFECTO_MESES).toBe(12);
    expect(periodicidadSiguiente(null)).toBe(12);
    expect(periodicidadSiguiente(undefined)).toBe(12);
    expect(periodicidadSiguiente(0)).toBe(12);
    expect(periodicidadSiguiente(-3)).toBe(12);
    expect(periodicidadSiguiente(999)).toBe(12);
  });
});

describe("fechaSiguienteVisita (día de cierre en Madrid + meses, a las 09:00)", () => {
  it("cierre en invierno + 12 meses → mismo día, 09:00 Madrid (08:00 UTC)", () => {
    expect(fechaSiguienteVisita(new Date("2026-12-03T17:45:00Z"), 12).toISOString()).toBe(
      "2027-12-03T08:00:00.000Z",
    );
  });
  it("cruza al horario de verano: 09:00 Madrid = 07:00 UTC", () => {
    expect(fechaSiguienteVisita(new Date("2026-12-03T10:00:00Z"), 6).toISOString()).toBe(
      "2027-06-03T07:00:00.000Z",
    );
  });
  it("el día es el de Madrid, no el de UTC (cierre a las 00:30 de Madrid)", () => {
    // 2026-12-03T23:30Z = 04-dic 00:30 en Madrid
    expect(fechaSiguienteVisita(new Date("2026-12-03T23:30:00Z"), 12).toISOString()).toBe(
      "2027-12-04T08:00:00.000Z",
    );
  });
  it("no desborda el mes (31-ago + 6 = 28-feb)", () => {
    expect(fechaSiguienteVisita(new Date("2026-08-31T10:00:00Z"), 6).toISOString()).toBe(
      "2027-02-28T08:00:00.000Z",
    );
  });
});

describe("decidirSiguienteVisita", () => {
  it("revisión periódica de un equipo sin contrato y sin otra visita → crea", () => {
    expect(decidirSiguienteVisita(base)).toEqual({ crear: true });
  });
  it("visita extra/puntual o de garantía → no", () => {
    expect(decidirSiguienteVisita({ ...base, kind: "one_off" })).toEqual({ crear: false, motivo: "tipo" });
    expect(decidirSiguienteVisita({ ...base, kind: "warranty" })).toEqual({ crear: false, motivo: "tipo" });
    expect(decidirSiguienteVisita({ ...base, kind: null })).toEqual({ crear: false, motivo: "tipo" });
  });
  it("con contrato (en la visita, en el equipo o en su instalación) → no", () => {
    expect(decidirSiguienteVisita({ ...base, contratoVisita: "c-1" })).toEqual({ crear: false, motivo: "contrato" });
    expect(decidirSiguienteVisita({ ...base, mantEnContrato: true })).toEqual({ crear: false, motivo: "contrato" });
    expect(
      decidirSiguienteVisita({ ...base, contratoEquipo: { status: "active", maintenance_included: true } }),
    ).toEqual({ crear: false, motivo: "contrato" });
    expect(
      decidirSiguienteVisita({ ...base, contratoEquipo: { status: "draft", maintenance_included: true } }),
    ).toEqual({ crear: false, motivo: "contrato" });
  });
  it("contrato terminado o sin mantenimiento → el equipo va como sin contrato", () => {
    expect(
      decidirSiguienteVisita({ ...base, contratoEquipo: { status: "completed", maintenance_included: true } }),
    ).toEqual({ crear: true });
    expect(
      decidirSiguienteVisita({ ...base, contratoEquipo: { status: "active", maintenance_included: false } }),
    ).toEqual({ crear: true });
  });
  it("ya tiene otra visita viva → no (idempotente ante reintento o doble cierre)", () => {
    expect(decidirSiguienteVisita({ ...base, visitasVivas: 1 })).toEqual({ crear: false, motivo: "ya_hay_visita" });
  });
  it("sin equipo, equipo o cliente de baja, Horeca → no", () => {
    expect(decidirSiguienteVisita({ ...base, equipoId: null })).toEqual({ crear: false, motivo: "sin_equipo" });
    expect(decidirSiguienteVisita({ ...base, equipoActivo: false })).toEqual({ crear: false, motivo: "equipo_inactivo" });
    expect(decidirSiguienteVisita({ ...base, clienteActivo: false })).toEqual({ crear: false, motivo: "cliente_inactivo" });
    expect(decidirSiguienteVisita({ ...base, sinMantenimientoPropio: true })).toEqual({
      crear: false,
      motivo: "sin_mantenimiento",
    });
  });
});
