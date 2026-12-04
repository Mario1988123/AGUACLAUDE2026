import { describe, expect, it } from "vitest";
import {
  accionesPosibles,
  estadoDeFichajes,
  estadoParaReloj,
  motivoFichajeNoValido,
  type FichajeHoy,
  type TipoFichaje,
} from "./estado-fichaje";

const f = (punch_kind: TipoFichaje, hora: string): FichajeHoy => ({
  punch_kind,
  punched_at: `2026-12-04T${hora}:00.000Z`,
});

describe("estadoDeFichajes", () => {
  it("sin fichajes → fuera", () => {
    expect(estadoDeFichajes([])).toEqual({ estado: "fuera" });
  });
  it("entrada → en jornada desde la entrada", () => {
    expect(estadoDeFichajes([f("clock_in", "08:00")])).toEqual({
      estado: "en_jornada",
      desde: "2026-12-04T08:00:00.000Z",
    });
  });
  it("descanso abierto → en descanso desde el inicio del descanso (orden indiferente)", () => {
    const r = estadoDeFichajes([f("break_start", "10:00"), f("clock_in", "08:00")]);
    expect(r).toEqual({ estado: "en_descanso", desde: "2026-12-04T10:00:00.000Z" });
  });
  it("descanso cerrado → en jornada desde la primera entrada", () => {
    const r = estadoDeFichajes([f("clock_in", "08:00"), f("break_start", "10:00"), f("break_end", "10:20")]);
    expect(r).toEqual({ estado: "en_jornada", desde: "2026-12-04T08:00:00.000Z" });
  });
  it("con salida → cerrada", () => {
    const r = estadoDeFichajes([f("clock_in", "08:00"), f("clock_out", "15:00")]);
    expect(r.estado).toBe("cerrada");
  });
});

describe("accionesPosibles", () => {
  it("cada estado ofrece solo lo que se puede hacer", () => {
    expect(accionesPosibles("fuera")).toEqual(["clock_in"]);
    expect(accionesPosibles("en_jornada")).toEqual(["break_start", "clock_out"]);
    expect(accionesPosibles("en_descanso")).toEqual(["break_end"]);
    expect(accionesPosibles("cerrada")).toEqual([]);
  });

  it("paridad: lo que se ofrece es exactamente lo que el servidor acepta", () => {
    const escenarios: FichajeHoy[][] = [
      [],
      [f("clock_in", "08:00")],
      [f("clock_in", "08:00"), f("break_start", "10:00")],
      [f("clock_in", "08:00"), f("break_start", "10:00"), f("break_end", "10:15")],
      [f("clock_in", "08:00"), f("clock_out", "15:00")],
    ];
    const todos: TipoFichaje[] = ["clock_in", "clock_out", "break_start", "break_end"];
    for (const hoy of escenarios) {
      const ofrecidas = accionesPosibles(estadoDeFichajes(hoy).estado);
      const aceptadas = todos.filter((t) => motivoFichajeNoValido(t, hoy) === null);
      expect(new Set(ofrecidas)).toEqual(new Set(aceptadas));
    }
  });
});

describe("motivoFichajeNoValido", () => {
  it("mantiene los textos de siempre", () => {
    expect(motivoFichajeNoValido("clock_in", [f("clock_in", "08:00")])).toMatch(/Ya fichaste entrada/);
    expect(motivoFichajeNoValido("clock_out", [f("clock_in", "08:00"), f("break_start", "09:00")])).toMatch(
      /Estás en descanso/,
    );
    expect(motivoFichajeNoValido("break_start", [f("clock_in", "08:00"), f("break_start", "09:00")])).toMatch(
      /Ya estás en descanso/,
    );
    expect(motivoFichajeNoValido("break_end", [f("clock_in", "08:00")])).toMatch(/No hay un descanso/);
    expect(motivoFichajeNoValido("clock_out", [])).toMatch(/No has fichado entrada/);
  });
});

describe("estadoParaReloj", () => {
  it("traduce al estado del widget", () => {
    expect(estadoParaReloj("fuera")).toBe("stopped");
    expect(estadoParaReloj("en_jornada")).toBe("working");
    expect(estadoParaReloj("en_descanso")).toBe("on_break");
    expect(estadoParaReloj("cerrada")).toBe("finished");
  });
});
