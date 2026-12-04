import { describe, expect, it } from "vitest";
import {
  cierrePruebaSinVenta,
  cortesConservacion,
  pruebaPurgable,
  restarMeses,
  rutasFirmas,
  type PruebaConservacion,
} from "./plazos";

const base: PruebaConservacion = {
  status: "rejected",
  decided_outcome: "rejected",
  generated_contract_id: null,
  decided_at: "2025-11-01T10:00:00Z",
  removed_at: null,
  expires_at: "2025-10-20T10:00:00Z",
  updated_at: "2025-11-01T10:00:00Z",
  customer_signature_path: "e/p/customer-1.png",
  representative_signature_path: "e/p/representative-1.png",
  customer_signer_tax_id: "12345678Z",
};

describe("restarMeses y cortes", () => {
  it("resta meses y años sin saltar de mes", () => {
    expect(restarMeses(new Date("2026-03-31T05:00:00Z"), 1).toISOString()).toBe("2026-02-28T05:00:00.000Z");
    const c = cortesConservacion(new Date("2026-12-04T03:00:00Z"));
    expect(c.firmasPrueba.toISOString()).toBe("2025-12-04T03:00:00.000Z");
    expect(c.ubicacionFichajes.toISOString()).toBe("2022-12-04T03:00:00.000Z");
    expect(c.mensajesChat.toISOString()).toBe("2024-12-04T03:00:00.000Z");
  });
});

describe("pruebas sin venta", () => {
  const corte = new Date("2025-12-04T00:00:00Z");
  it("rechazada hace más de 12 meses con firma: se purga", () => {
    expect(cierrePruebaSinVenta(base)).toBe("2025-11-01T10:00:00Z");
    expect(pruebaPurgable(base, corte)).toBe(true);
    expect(rutasFirmas(base)).toHaveLength(2);
  });
  it("cerrada hace menos de 12 meses: no", () => {
    expect(pruebaPurgable({ ...base, decided_at: "2026-01-10T00:00:00Z" }, corte)).toBe(false);
  });
  it("se la quedó o generó contrato: nunca", () => {
    expect(pruebaPurgable({ ...base, decided_outcome: "accepted" }, corte)).toBe(false);
    expect(pruebaPurgable({ ...base, generated_contract_id: "c1" }, corte)).toBe(false);
  });
  it("abierta (instalada, agendada…): nunca", () => {
    expect(pruebaPurgable({ ...base, status: "installed" }, corte)).toBe(false);
    expect(pruebaPurgable({ ...base, status: "accepted" }, corte)).toBe(false);
  });
  it("caducada sin decisión cuenta desde que caducó", () => {
    const caducada = { ...base, status: "expired", decided_outcome: null, decided_at: null };
    expect(cierrePruebaSinVenta(caducada)).toBe("2025-10-20T10:00:00Z");
    expect(pruebaPurgable(caducada, corte)).toBe(true);
  });
  it("ya purgada (sin firma ni DNI): no se vuelve a tocar", () => {
    const limpia = { ...base, customer_signature_path: null, representative_signature_path: null, customer_signer_tax_id: null };
    expect(pruebaPurgable(limpia, corte)).toBe(false);
  });
});
