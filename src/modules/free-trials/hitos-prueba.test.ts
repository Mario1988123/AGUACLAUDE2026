import { describe, expect, it } from "vitest";
import { claveAviso, destinoHito, hitoActual, KIND_HITO } from "./hitos-prueba";

// Instalada el 1-dic-2026 a las 10:00 de Madrid, 7 días → termina el 8-dic.
const instalada = {
  status: "installed",
  installed_at: "2026-12-01T09:00:00.000Z",
  duration_days: 7,
  scheduled_at: null,
};
const dia = (d: number) => new Date(Date.UTC(2026, 11, d, 8, 0, 0));

describe("hitos de la prueba gratuita", () => {
  it("bienvenida en la primera mitad", () => {
    expect(hitoActual(instalada, dia(1))).toBe("bienvenida");
    expect(hitoActual(instalada, dia(4))).toBe("bienvenida"); // 3 de 7 transcurridos
  });

  it("mitad desde la mitad hasta el día anterior al fin", () => {
    expect(hitoActual(instalada, dia(5))).toBe("mitad"); // 4 de 7
    expect(hitoActual(instalada, dia(7))).toBe("mitad");
  });

  it("decisión el último día y después, mientras siga instalada", () => {
    expect(hitoActual(instalada, dia(8))).toBe("decision");
    expect(hitoActual(instalada, dia(12))).toBe("decision");
  });

  it("pruebas cortas no tienen aviso de mitad", () => {
    const corta = { ...instalada, duration_days: 3 };
    expect(hitoActual(corta, dia(3))).toBe("bienvenida");
    expect(hitoActual(corta, dia(4))).toBe("decision");
  });

  it("terminada sin decidir y agendada sin hacer", () => {
    expect(hitoActual({ ...instalada, status: "expired" }, dia(15))).toBe("sin_decidir");
    const agendada = { status: "scheduled", installed_at: null, duration_days: 7, scheduled_at: "2026-12-02T09:00:00.000Z" };
    expect(hitoActual(agendada, dia(2))).toBeNull();
    expect(hitoActual(agendada, dia(3))).toBe("agendada_sin_hacer");
    expect(hitoActual({ ...agendada, status: "accepted" }, dia(3))).toBeNull();
  });

  it("cada hito tiene su kind y su destinatario", () => {
    expect(new Set(Object.values(KIND_HITO)).size).toBe(5);
    expect(KIND_HITO.bienvenida).toBe("free_trial.installed");
    expect(destinoHito("mitad")).toEqual({ comercial: true, roles: [] });
    expect(destinoHito("sin_decidir")).toEqual({ comercial: true, roles: ["company_admin"] });
    expect(destinoHito("agendada_sin_hacer").comercial).toBe(false);
    expect(claveAviso("k", "s")).toBe("k|s");
  });
});
