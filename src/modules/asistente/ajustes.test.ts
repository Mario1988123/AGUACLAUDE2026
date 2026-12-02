import { describe, expect, it } from "vitest";
import {
  esVisionApps,
  extraConVisionApps,
  multiDireccionDesdeExtra,
  parteTecnicoDesdeExtra,
  visionAppsDesdeExtra,
} from "./ajustes";

describe("visionAppsDesdeExtra (falla cerrado)", () => {
  it("lee 'as' y 'default'", () => {
    expect(visionAppsDesdeExtra({ vision_apps: "as" })).toBe("as");
    expect(visionAppsDesdeExtra({ vision_apps: "default" })).toBe("default");
  });

  it("sin valor, null, array o tipo raro → default", () => {
    for (const extra of [undefined, null, {}, [], "as", 1, true]) {
      expect(visionAppsDesdeExtra(extra)).toBe("default");
    }
  });

  it("valores desconocidos o con otra forma → default", () => {
    for (const v of ["AS", " as", "si", "", null, true, 1, { as: true }, ["as"]]) {
      expect(visionAppsDesdeExtra({ vision_apps: v })).toBe("default");
    }
  });

  it("no confunde la clave del diseño antiguo (asistente.activo)", () => {
    expect(visionAppsDesdeExtra({ asistente: { activo: true } })).toBe("default");
  });
});

describe("extraConVisionApps (no pisa otras claves)", () => {
  it("conserva el resto de claves de extra", () => {
    const extra = { avisos_desactivados: ["stock.low"], email_resend: { from: "x" } };
    expect(extraConVisionApps(extra, "as")).toEqual({ ...extra, vision_apps: "as" });
    // no muta el original
    expect(extra).not.toHaveProperty("vision_apps");
  });

  it("parte de {} si extra no es un objeto", () => {
    expect(extraConVisionApps(null, "default")).toEqual({ vision_apps: "default" });
    expect(extraConVisionApps(["x"], "as")).toEqual({ vision_apps: "as" });
  });
});

describe("esVisionApps", () => {
  it("solo acepta los dos valores", () => {
    expect(esVisionApps("as")).toBe(true);
    expect(esVisionApps("default")).toBe(true);
    expect(esVisionApps("clasico")).toBe(false);
    expect(esVisionApps(undefined)).toBe(false);
  });
});

describe("multiDireccionDesdeExtra (encendido por defecto desde 02-12)", () => {
  it("sin Visión apps en AS, apagado", () => {
    for (const extra of [undefined, null, {}, [], "x", { vision_apps: "default" }, { multi_direccion: true }]) {
      expect(multiDireccionDesdeExtra(extra)).toBe(false);
    }
  });

  it("con AS, encendido salvo false explícito", () => {
    expect(multiDireccionDesdeExtra({ vision_apps: "as" })).toBe(true);
    expect(multiDireccionDesdeExtra({ vision_apps: "as", multi_direccion: true })).toBe(true);
    expect(multiDireccionDesdeExtra({ vision_apps: "as", multi_direccion: false })).toBe(false);
  });
});

describe("parteTecnicoDesdeExtra (apagado por defecto, solo true explícito)", () => {
  it("sin Visión apps en AS, apagado aunque diga true", () => {
    for (const extra of [undefined, null, {}, [], "x", { vision_apps: "default", parte_tecnico: true }, { parte_tecnico: true }]) {
      expect(parteTecnicoDesdeExtra(extra)).toBe(false);
    }
  });

  it("con AS, solo el booleano true lo enciende", () => {
    expect(parteTecnicoDesdeExtra({ vision_apps: "as" })).toBe(false);
    expect(parteTecnicoDesdeExtra({ vision_apps: "as", parte_tecnico: false })).toBe(false);
    expect(parteTecnicoDesdeExtra({ vision_apps: "as", parte_tecnico: "true" })).toBe(false);
    expect(parteTecnicoDesdeExtra({ vision_apps: "as", parte_tecnico: 1 })).toBe(false);
    expect(parteTecnicoDesdeExtra({ vision_apps: "as", parte_tecnico: true })).toBe(true);
  });
});
