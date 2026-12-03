import { describe, expect, it } from "vitest";
import {
  destinoRecordatorio,
  fechaCortaMadrid,
  pendientesDeAviso,
  tituloSinTecnico,
  tituloVencida,
} from "./avisos-visitas";

describe("destinoRecordatorio (correo al cliente solo con técnico)", () => {
  it("con técnico → al cliente", () => {
    expect(destinoRecordatorio({ technician_user_id: "u-1" })).toBe("cliente");
  });
  it("sin técnico → aviso a la oficina, no al cliente", () => {
    expect(destinoRecordatorio({ technician_user_id: null })).toBe("oficina_sin_tecnico");
  });
});

describe("textos de aviso (fecha en Madrid)", () => {
  it("usa el día de Madrid aunque en UTC sea el anterior", () => {
    // 11-dic 23:30 UTC = 12-dic 00:30 en Madrid
    expect(fechaCortaMadrid("2026-12-11T23:30:00Z")).toBe("12/12/2026");
  });
  it("títulos", () => {
    expect(tituloSinTecnico("2026-12-12T08:00:00Z")).toBe("Visita del 12/12/2026 sin técnico asignado");
    expect(tituloVencida("2026-11-27T08:00:00Z")).toBe("Visita del 27/11/2026 vencida sin cerrar");
  });
});

describe("pendientesDeAviso (una sola vez por visita)", () => {
  it("quita las ya avisadas y los repetidos", () => {
    expect(pendientesDeAviso(["a", "b", "c", "a"], ["b", null])).toEqual(["a", "c"]);
  });
  it("si ya están todas avisadas, nada", () => {
    expect(pendientesDeAviso(["a"], ["a"])).toEqual([]);
  });
});
