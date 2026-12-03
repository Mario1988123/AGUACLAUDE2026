import { describe, expect, it } from "vitest";
import { puedeCambiarPeriodicidad } from "./periodicidad-permiso";

const base = {
  actual: { periodicidad: 6, meses: 24 },
  nuevo: { periodicidad: 12, meses: 24 },
};

describe("puedeCambiarPeriodicidad", () => {
  it("instalación abierta: permitido aunque no sea nivel 1/2", () => {
    expect(puedeCambiarPeriodicidad({ ...base, estadoInstalacion: "in_progress", esNivel12: false })).toBe("permitido");
  });
  it("cerrada y técnico: denegado si cambia", () => {
    expect(puedeCambiarPeriodicidad({ ...base, estadoInstalacion: "completed", esNivel12: false })).toBe("denegado");
    expect(puedeCambiarPeriodicidad({ ...base, estadoInstalacion: "cancelled", esNivel12: false })).toBe("denegado");
  });
  it("cerrada y técnico con los mismos valores: sin cambios", () => {
    expect(
      puedeCambiarPeriodicidad({
        estadoInstalacion: "completed",
        esNivel12: false,
        actual: { periodicidad: 6, meses: 24 },
        nuevo: { periodicidad: 6, meses: 24 },
      }),
    ).toBe("sin_cambios");
  });
  it("cerrada y nivel 1/2: permitido", () => {
    expect(puedeCambiarPeriodicidad({ ...base, estadoInstalacion: "completed", esNivel12: true })).toBe("permitido");
  });
});
