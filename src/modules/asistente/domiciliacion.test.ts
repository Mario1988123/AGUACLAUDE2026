import { describe, expect, it } from "vitest";
import { enlaceWhatsapp, estadoMandatoGc, haceCuanto, mensajeWhatsappMandato } from "./domiciliacion";

const m = (status: string, created_at = "2026-12-01T10:00:00Z") => ({ status, bank_name: "Banco", iban_last4: "1234", created_at });
const f = (status: string, created_at = "2026-12-01T10:00:00Z", redirect_url = "https://pay-sandbox.gocardless.com/flow/RE1") => ({
  status,
  redirect_url,
  created_at,
});

describe("estadoMandatoGc", () => {
  it("sin nada: sin enviar", () => {
    expect(estadoMandatoGc([], [])).toEqual({ estado: "sin_enviar" });
  });
  it("con enlace creado y sin completar: enlace enviado, el más reciente", () => {
    const r = estadoMandatoGc([], [f("created", "2026-12-01T09:00:00Z", "a"), f("created", "2026-12-01T11:00:00Z", "b"), f("completed")]);
    expect(r).toEqual({ estado: "enlace_enviado", enlace: "b", creadoEn: "2026-12-01T11:00:00Z" });
  });
  it("mandato que ya sirve para cobrar: firmado (manda sobre los enlaces)", () => {
    expect(estadoMandatoGc([m("pending_submission")], [f("created")]).estado).toBe("firmado");
    expect(estadoMandatoGc([m("active")], []).estado).toBe("firmado");
  });
  it("mandato cancelado o fallido no cuenta como firmado", () => {
    expect(estadoMandatoGc([m("cancelled"), m("failed")], []).estado).toBe("sin_enviar");
  });
});

describe("WhatsApp", () => {
  it("móvil español de 9 cifras: antepone 34", () => {
    expect(enlaceWhatsapp("612 345 678", "hola")).toBe("https://wa.me/34612345678?text=hola");
  });
  it("con + o 00 respeta el prefijo", () => {
    expect(enlaceWhatsapp("+33 612345678", "x")).toBe("https://wa.me/33612345678?text=x");
    expect(enlaceWhatsapp("0033612345678", "x")).toBe("https://wa.me/33612345678?text=x");
  });
  it("sin teléfono: wa.me sin número", () => {
    expect(enlaceWhatsapp(null, "a b")).toBe("https://wa.me/?text=a%20b");
  });
  it("el mensaje lleva el enlace", () => {
    expect(mensajeWhatsappMandato("Ana", "https://x")).toContain("https://x");
    expect(mensajeWhatsappMandato("", "https://x").startsWith("Hola.")).toBe(true);
  });
});

describe("haceCuanto", () => {
  const ahora = new Date("2026-12-02T12:00:00Z");
  it("minutos, horas y días", () => {
    expect(haceCuanto("2026-12-02T11:55:00Z", ahora)).toBe("hace 5 min");
    expect(haceCuanto("2026-12-02T09:00:00Z", ahora)).toBe("hace 3 h");
    expect(haceCuanto("2026-12-01T12:00:00Z", ahora)).toBe("hace 1 día");
  });
});
