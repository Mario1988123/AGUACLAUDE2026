import { describe, expect, it } from "vitest";
import { anadirNotas, autorDeSesion, cabeceraNota } from "./notas-historial";

// 03/12/2026 13:05 UTC = 14:05 en Madrid (invierno, UTC+1).
const FECHA = "2026-12-03T13:05:00.000Z";

describe("cabeceraNota", () => {
  it("fecha y hora de Madrid con autor", () => {
    expect(cabeceraNota({ fecha: FECHA, autor: "Fernando" })).toBe("[03/12/2026 14:05 · Fernando]");
  });
  it("sin autor", () => {
    expect(cabeceraNota({ fecha: FECHA, autor: null })).toBe("[03/12/2026 14:05]");
    expect(cabeceraNota({ fecha: FECHA, autor: "   " })).toBe("[03/12/2026 14:05]");
  });
  it("horario de verano (UTC+2)", () => {
    expect(cabeceraNota({ fecha: "2026-07-01T22:30:00.000Z" })).toBe("[02/07/2026 00:30]");
  });
});

describe("anadirNotas", () => {
  const firma = { fecha: FECHA, autor: "Fernando" };

  it("sin notas nuevas no toca nada (ni recorta)", () => {
    expect(anadirNotas("Llamar antes  ", "", firma)).toBe("Llamar antes  ");
    expect(anadirNotas("Llamar antes", "   ", firma)).toBe("Llamar antes");
    expect(anadirNotas("Llamar antes", null, firma)).toBe("Llamar antes");
    expect(anadirNotas(null, undefined, firma)).toBeNull();
    expect(anadirNotas("", "", firma)).toBe("");
  });

  it("conserva las de la oficina y añade las del técnico debajo", () => {
    expect(anadirNotas("Llamar antes de ir", "Cambiado el filtro", firma)).toBe(
      "Llamar antes de ir\n\n[03/12/2026 14:05 · Fernando]\nCambiado el filtro",
    );
  });

  it("sin notas previas solo queda el bloque nuevo", () => {
    expect(anadirNotas(null, " Todo bien ", firma)).toBe("[03/12/2026 14:05 · Fernando]\nTodo bien");
    expect(anadirNotas("  \n ", "Todo bien", firma)).toBe("[03/12/2026 14:05 · Fernando]\nTodo bien");
  });

  it("varios cierres se apilan como historial", () => {
    const uno = anadirNotas("Oficina", "Primera", firma);
    const dos = anadirNotas(uno, "Segunda", { fecha: "2026-12-04T08:00:00.000Z", autor: "Ana" });
    expect(dos).toBe("Oficina\n\n[03/12/2026 14:05 · Fernando]\nPrimera\n\n[04/12/2026 09:00 · Ana]\nSegunda");
  });
});

describe("autorDeSesion", () => {
  it("nombre, si no correo, si no null", () => {
    expect(autorDeSesion({ full_name: "Fernando", email: "f@x.es" })).toBe("Fernando");
    expect(autorDeSesion({ full_name: " ", email: "f@x.es" })).toBe("f@x.es");
    expect(autorDeSesion({ full_name: null, email: null })).toBeNull();
  });
});
