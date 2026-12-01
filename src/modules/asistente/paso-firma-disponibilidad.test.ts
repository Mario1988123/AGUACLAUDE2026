import { describe, expect, it } from "vitest";
import { disponibilidadAGuardar } from "./paso-firma";
import type { Disponibilidad } from "@/modules/free-trials/disponibilidad";

const semanal: Disponibilidad = { modo: "semanal", franjas: [{ dias: [1, 3], desde: "10:00", hasta: "12:00" }] };
const fechas: Disponibilidad = { modo: "fechas", franjas: [{ fecha: "2026-12-10", desde: "16:00", hasta: "20:00" }] };

describe("disponibilidadAGuardar", () => {
  it("sin valor no se escribe nada (lo clásico no recibe la columna)", () => {
    expect(disponibilidadAGuardar(null, null)).toBeNull();
    expect(disponibilidadAGuardar(null, semanal)).toBeNull();
  });

  it("con valor nuevo se escribe", () => {
    expect(disponibilidadAGuardar(semanal, null)).toEqual(semanal);
    expect(disponibilidadAGuardar(fechas, semanal)).toEqual(fechas);
  });

  it("igual a la guardada no se vuelve a escribir (reintentos de firma)", () => {
    expect(disponibilidadAGuardar({ ...semanal, franjas: [...semanal.franjas] }, semanal)).toBeNull();
  });
});
