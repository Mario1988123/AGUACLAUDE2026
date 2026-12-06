import { describe, expect, it } from "vitest";
import {
  ESTADOS_AVISO_CONFIRMACION,
  cambiaDiaVisita,
  reinicioAvisosCliente,
  ventanaAvisoConfirmacion,
} from "./aviso-cliente-fecha";

/**
 * Aviso «confirma tu visita» (Mario 2026-12-05): también para «Por confirmar»
 * y reinicio al cambiar de día.
 */

describe("aviso de 14 días", () => {
  it("sale también a las visitas «Por confirmar» (preprogrammed); la víspera no cambia", () => {
    expect(ESTADOS_AVISO_CONFIRMACION).toContain("preprogrammed");
    expect(ESTADOS_AVISO_CONFIRMACION).toContain("scheduled");
  });

  it("la ventana va de pasado mañana (Madrid) a ahora + 15 días: no se pierden las movidas a menos de 13 días", () => {
    const ahora = new Date("2026-12-05T09:00:00Z");
    const { desde, hasta } = ventanaAvisoConfirmacion(ahora);
    // 7-dic 00:00 en Madrid = 6-dic 23:00 UTC.
    expect(desde).toBe("2026-12-06T23:00:00.000Z");
    expect(hasta).toBe("2026-12-20T09:00:00.000Z");
    // Una visita movida a dentro de 5 días entra (antes, [13 d, 15 d], no).
    const en5 = new Date("2026-12-10T10:00:00Z").toISOString();
    expect(en5 >= desde && en5 <= hasta).toBe(true);
    // La de mañana no (tiene la víspera).
    const manana = new Date("2026-12-06T10:00:00Z").toISOString();
    expect(manana >= desde).toBe(false);
  });
});

describe("reinicio del aviso al cambiar la fecha", () => {
  it("cambiar de día vacía los avisos al cliente", () => {
    expect(reinicioAvisosCliente("2026-12-20T09:00:00Z", "2026-12-22T09:00:00Z")).toEqual({
      customer_reminder_sent_at: null,
      customer_day_before_sent_at: null,
    });
  });
  it("cambiar solo la hora el mismo día (Madrid) no reinicia: no se duplica el correo", () => {
    expect(reinicioAvisosCliente("2026-12-20T09:00:00Z", "2026-12-20T15:00:00Z")).toEqual({});
    // 23:30 Madrid del 20 y 00:30 Madrid del 21 son días distintos aunque UTC no lo parezca.
    expect(cambiaDiaVisita("2026-12-20T22:30:00Z", "2026-12-20T23:30:00Z")).toBe(true);
  });
  it("sin fecha previa cuenta como cambio; sin fecha nueva, no", () => {
    expect(cambiaDiaVisita(null, "2026-12-20T09:00:00Z")).toBe(true);
    expect(cambiaDiaVisita("2026-12-20T09:00:00Z", null)).toBe(false);
  });
});
