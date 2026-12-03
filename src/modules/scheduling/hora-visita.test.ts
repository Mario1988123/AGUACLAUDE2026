import { describe, expect, it } from "vitest";
import {
  esHoraSinFijar,
  fechaVisitaMadrid,
  horaEnPuntoMadrid,
  nueveMadrid,
  sumarMesesMadrid,
} from "./fechas-madrid";

describe("nueveMadrid (09:00 de Madrid, cambio de hora correcto)", () => {
  it("invierno: 09:00 Madrid = 08:00 UTC", () => {
    expect(nueveMadrid("2026-12-12").toISOString()).toBe("2026-12-12T08:00:00.000Z");
  });
  it("verano: 09:00 Madrid = 07:00 UTC", () => {
    expect(nueveMadrid("2027-07-01").toISOString()).toBe("2027-07-01T07:00:00.000Z");
  });
  it("día del cambio a verano (29-mar-2026) y a invierno (25-oct-2026)", () => {
    expect(nueveMadrid("2026-03-29").toISOString()).toBe("2026-03-29T07:00:00.000Z");
    expect(nueveMadrid("2026-10-25").toISOString()).toBe("2026-10-25T08:00:00.000Z");
  });
  it("rechaza una clave mal formada", () => {
    expect(() => nueveMadrid("12/12/2026")).toThrow();
  });
});

describe("esHoraSinFijar", () => {
  it("medianoche UTC (01:00 o 02:00 de Madrid) es hora sin fijar", () => {
    expect(esHoraSinFijar(new Date("2026-12-12T00:00:00Z"))).toBe(true); // 01:00
    expect(esHoraSinFijar(new Date("2027-06-12T00:00:00Z"))).toBe(true); // 02:00
  });
  it("02:00 de Madrid en invierno (arrastrada del verano) también", () => {
    expect(esHoraSinFijar(new Date("2026-12-12T01:00:00Z"))).toBe(true);
  });
  it("medianoche de Madrid también", () => {
    expect(esHoraSinFijar(new Date("2026-12-11T23:00:00Z"))).toBe(true);
  });
  it("una hora real no", () => {
    expect(esHoraSinFijar(new Date("2026-12-12T08:00:00Z"))).toBe(false); // 09:00
    expect(esHoraSinFijar(new Date("2026-12-12T00:30:00Z"))).toBe(false); // 01:30
    expect(esHoraSinFijar(new Date("2026-12-12T02:00:00Z"))).toBe(false); // 03:00
    expect(esHoraSinFijar(new Date("2026-12-12T00:00:05Z"))).toBe(false); // con segundos
  });
});

describe("fechaVisitaMadrid", () => {
  it("solo fecha → 09:00 Madrid de ese día", () => {
    expect(fechaVisitaMadrid("2026-12-12").toISOString()).toBe("2026-12-12T08:00:00.000Z");
    expect(fechaVisitaMadrid("2027-08-03").toISOString()).toBe("2027-08-03T07:00:00.000Z");
  });
  it("instante a medianoche UTC → 09:00 Madrid del mismo día", () => {
    expect(fechaVisitaMadrid("2026-12-12T00:00:00Z").toISOString()).toBe(
      "2026-12-12T08:00:00.000Z",
    );
    expect(fechaVisitaMadrid(new Date("2027-06-12T00:00:00Z")).toISOString()).toBe(
      "2027-06-12T07:00:00.000Z",
    );
  });
  it("respeta una hora real", () => {
    expect(fechaVisitaMadrid("2026-12-12T15:30:00Z").toISOString()).toBe(
      "2026-12-12T15:30:00.000Z",
    );
  });
  it("no muta el Date de entrada", () => {
    const d = new Date("2026-12-12T00:00:00Z");
    fechaVisitaMadrid(d);
    expect(d.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });
  it("fecha no válida se devuelve como Invalid Date", () => {
    expect(isNaN(fechaVisitaMadrid("no-es-fecha").getTime())).toBe(true);
  });
  it("una serie anclada a las 09:00 sigue a las 09:00 al cruzar el cambio de hora", () => {
    const ancla = fechaVisitaMadrid("2026-06-15"); // verano
    expect(sumarMesesMadrid(ancla, 6).toISOString()).toBe("2026-12-15T08:00:00.000Z"); // invierno, 09:00
  });
});

describe("horaEnPuntoMadrid (reprogramación pública, M1)", () => {
  it("«mañana» (10:00) y «tarde» (16:00) en hora de Madrid, no del servidor", () => {
    expect(horaEnPuntoMadrid("2026-12-15", 10).toISOString()).toBe("2026-12-15T09:00:00.000Z");
    expect(horaEnPuntoMadrid("2027-07-15", 10).toISOString()).toBe("2027-07-15T08:00:00.000Z");
    expect(horaEnPuntoMadrid("2027-07-15", 16).toISOString()).toBe("2027-07-15T14:00:00.000Z");
  });
  it("rechaza fechas u horas no válidas", () => {
    expect(() => horaEnPuntoMadrid("15-12-2026", 10)).toThrow();
    expect(() => horaEnPuntoMadrid("2026-12-15", 24)).toThrow();
  });
});
