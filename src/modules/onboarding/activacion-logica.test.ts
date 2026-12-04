import { describe, expect, it } from "vitest";
import {
  PASOS_ACTIVACION,
  ROLES_TECNICO_ACTIVACION,
  combinarFuentes,
  fechaCorta,
  fechaMasAntigua,
  mostrarTarjetaActivacion,
  resumirActivacion,
  type FechasActivacion,
} from "./activacion-logica";

const TODAS: FechasActivacion = Object.fromEntries(
  PASOS_ACTIVACION.map((p) => [p.clave, "2026-11-10T10:00:00.000Z"]),
);

describe("resumirActivacion", () => {
  it("sin nada hecho: 0 de 8 y el siguiente es el primer lead", () => {
    const r = resumirActivacion(Object.fromEntries(PASOS_ACTIVACION.map((p) => [p.clave, null])));
    expect(r.total).toBe(8);
    expect(r.hechos).toBe(0);
    expect(r.completa).toBe(false);
    expect(r.siguiente?.clave).toBe("primer_lead");
    expect(r.pasos.every((p) => !p.sinDatos)).toBe(true);
  });

  it("todo hecho: completa y sin siguiente", () => {
    const r = resumirActivacion(TODAS);
    expect(r.hechos).toBe(8);
    expect(r.completa).toBe(true);
    expect(r.siguiente).toBeNull();
  });

  it("una consulta fallida (undefined) sale como sin datos, no cuenta y no se sugiere", () => {
    const r = resumirActivacion({ ...TODAS, primer_lead: undefined, primera_prueba: null });
    const lead = r.pasos.find((p) => p.clave === "primer_lead")!;
    expect(lead.sinDatos).toBe(true);
    expect(lead.hecho).toBe(false);
    expect(r.hechos).toBe(6);
    expect(r.siguiente?.clave).toBe("primera_prueba");
  });

  it("guarda la fecha del primero", () => {
    const r = resumirActivacion({ primer_contrato: "2026-10-01T08:00:00.000Z" });
    expect(r.pasos.find((p) => p.clave === "primer_contrato")!.fecha).toBe("2026-10-01T08:00:00.000Z");
  });
});

describe("fechaMasAntigua / combinarFuentes", () => {
  it("elige la más antigua e ignora nulos y fechas rotas", () => {
    expect(fechaMasAntigua(null, "2026-11-02T00:00:00Z", "basura", "2026-10-01T00:00:00Z", undefined)).toBe(
      "2026-10-01T00:00:00Z",
    );
    expect(fechaMasAntigua(null, undefined)).toBeNull();
  });

  it("si todas las fuentes fallan es sin datos; si alguna responde, vale lo que haya", () => {
    expect(combinarFuentes(undefined, undefined)).toBeUndefined();
    expect(combinarFuentes(undefined, null)).toBeNull();
    expect(combinarFuentes(undefined, "2026-11-01T00:00:00Z")).toBe("2026-11-01T00:00:00Z");
  });
});

describe("mostrarTarjetaActivacion", () => {
  it("incompleta se muestra aunque esté marcada como oculta", () => {
    const r = resumirActivacion({ primer_lead: null });
    expect(mostrarTarjetaActivacion(r, true)).toBe(true);
  });
  it("completa se oculta solo si el admin la ocultó", () => {
    const r = resumirActivacion(TODAS);
    expect(mostrarTarjetaActivacion(r, false)).toBe(true);
    expect(mostrarTarjetaActivacion(r, true)).toBe(false);
  });
});

describe("fechaCorta", () => {
  it("formatea en hora de Madrid y no rompe con fechas inválidas", () => {
    // 23:30 UTC del 31-12 ya es 1 de enero en Madrid.
    expect(fechaCorta("2025-12-31T23:30:00Z")).toMatch(/^1 ene/);
    expect(fechaCorta("nada")).toBe("");
  });
});

describe("ROLES_TECNICO_ACTIVACION", () => {
  it("cuenta instaladores y director técnico, no comerciales", () => {
    expect(ROLES_TECNICO_ACTIVACION).toContain("installer");
    expect(ROLES_TECNICO_ACTIVACION).toContain("technical_director");
    expect(ROLES_TECNICO_ACTIVACION).not.toContain("sales_rep");
  });
});
