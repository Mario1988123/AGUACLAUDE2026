import { describe, expect, it } from "vitest";
import {
  diasRetraso,
  esCobroEnMano,
  nombreMetodo,
  puedeAvisarImpago,
  venceEl,
  type PagoEnMano,
} from "./impagos-en-mano";

const pago = (o: Partial<PagoEnMano> = {}): PagoEnMano => ({
  id: "p1",
  contract_id: "c1",
  method: "cash",
  moment: "on_installation",
  status: "pending",
  cobrar_en_oficina: false,
  cobrar_en_oficina_at: null,
  ...o,
});

// 10:00 de Madrid del 1 de diciembre de 2026 (invierno, UTC+1).
const firma = "2026-12-01T09:00:00.000Z";
const instalacion = "2026-12-01T09:00:00.000Z";
const ctx = { firmadoEn: firma, instaladoEn: instalacion };

describe("cobros en mano", () => {
  it("solo efectivo, tarjeta, bizum, transferencia o pago en oficina, y pendientes", () => {
    expect(esCobroEnMano(pago({ method: "cash" }))).toBe(true);
    expect(esCobroEnMano(pago({ method: "card" }))).toBe(true);
    expect(esCobroEnMano(pago({ method: "bizum" }))).toBe(true);
    expect(esCobroEnMano(pago({ method: "transfer" }))).toBe(true);
    expect(esCobroEnMano(pago({ method: "direct_debit" }))).toBe(false);
    expect(esCobroEnMano(pago({ method: "financing" }))).toBe(false);
    expect(esCobroEnMano(pago({ method: "direct_debit", cobrar_en_oficina: true }))).toBe(true);
    expect(esCobroEnMano(pago({ status: "collected_pending_validation" }))).toBe(false);
    expect(esCobroEnMano(pago({ status: "validated" }))).toBe(false);
  });

  it("las cuotas periódicas no cuentan (no tienen vencimiento)", () => {
    expect(esCobroEnMano(pago({ moment: "periodic", method: "transfer" }))).toBe(false);
  });

  it("plazos: firma +7, instalación +3, intermedio +7, oficina +7", () => {
    expect(venceEl(pago({ moment: "on_signature" }), ctx)).toBe("2026-12-08");
    expect(venceEl(pago({ moment: "on_installation" }), ctx)).toBe("2026-12-04");
    expect(venceEl(pago({ moment: "intermediate" }), ctx)).toBe("2026-12-08");
    expect(
      venceEl(pago({ cobrar_en_oficina: true, cobrar_en_oficina_at: "2026-12-02T10:00:00.000Z" }), ctx),
    ).toBe("2026-12-09");
    // Sin fecha de envío a oficina: desde la instalación.
    expect(venceEl(pago({ cobrar_en_oficina: true }), ctx)).toBe("2026-12-08");
  });

  it("sin firma o sin instalación no vence", () => {
    expect(venceEl(pago({ moment: "on_signature" }), { firmadoEn: null, instaladoEn: null })).toBeNull();
    expect(venceEl(pago({ moment: "on_installation" }), { firmadoEn: firma, instaladoEn: null })).toBeNull();
  });

  it("días de retraso solo cuando ya pasó el plazo", () => {
    expect(diasRetraso(pago(), ctx, "2026-12-04")).toBeNull();
    expect(diasRetraso(pago(), ctx, "2026-12-05")).toBe(1);
    expect(diasRetraso(pago(), ctx, "2026-12-14")).toBe(10);
  });

  it("como mucho un aviso por semana", () => {
    const ahora = new Date("2026-12-10T08:00:00.000Z");
    expect(puedeAvisarImpago(null, ahora)).toBe(true);
    expect(puedeAvisarImpago("2026-12-05T08:00:00.000Z", ahora)).toBe(false);
    expect(puedeAvisarImpago("2026-12-03T08:00:05.000Z", ahora)).toBe(true); // 7 días (segundos de margen)
  });

  it("nombre legible del método", () => {
    expect(nombreMetodo(pago({ method: "cash" }))).toBe("efectivo");
    expect(nombreMetodo(pago({ cobrar_en_oficina: true }))).toBe("pago en oficina");
  });
});
