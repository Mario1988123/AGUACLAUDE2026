import { describe, expect, it } from "vitest";
import { horaDeRecordatorio, momentoRecordatorio, textoCarga } from "./recordatorio-carga-logica";

describe("recordatorio de carga de furgoneta", () => {
  it("a primera hora, la carga de hoy", () => {
    expect(momentoRecordatorio(7, true)).toBe("hoy");
    expect(momentoRecordatorio(7, false)).toBe("hoy");
  });
  it("la víspera, al acabar su última tarea", () => {
    expect(momentoRecordatorio(15, false)).toBe("manana");
    expect(momentoRecordatorio(15, true)).toBeNull();
  });
  it("a las 20, aunque le quede trabajo; fuera de horas, nada", () => {
    expect(momentoRecordatorio(20, true)).toBe("manana");
    expect(momentoRecordatorio(13, false)).toBeNull();
    expect(momentoRecordatorio(21, false)).toBeNull();
    expect(momentoRecordatorio(3, false)).toBeNull();
    expect(horaDeRecordatorio(3)).toBe(false);
    expect(horaDeRecordatorio(7)).toBe(true);
    expect(horaDeRecordatorio(18)).toBe(true);
  });
  it("texto de la carga", () => {
    expect(textoCarga([{ nombre: "Ósmosis", aCargar: 2 }, { nombre: "Filtro", aCargar: 0 }])).toBe("2 × Ósmosis");
    expect(
      textoCarga(
        [1, 2, 3, 4, 5, 6].map((n) => ({ nombre: `P${n}`, aCargar: 1 })),
        4,
      ),
    ).toBe("1 × P1, 1 × P2, 1 × P3, 1 × P4 y 2 más");
  });
});
