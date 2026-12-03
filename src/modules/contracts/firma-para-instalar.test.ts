import { describe, expect, it } from "vitest";
import { firmaParaInstalar } from "./firma-para-instalar";

describe("firmaParaInstalar (I6)", () => {
  it("signed, active y validated están firmados", () => {
    for (const s of ["signed", "active", "validated"]) expect(firmaParaInstalar(s, null)).toBe("firmado");
  });
  it("pending_data con firma: firmado con datos pendientes", () => {
    expect(firmaParaInstalar("pending_data", "2026-12-01T10:00:00Z")).toBe("firmado_faltan_datos");
  });
  it("pending_data sin firma, borrador o pendiente de firma: sin firmar", () => {
    expect(firmaParaInstalar("pending_data", null)).toBe("sin_firmar");
    expect(firmaParaInstalar("draft", null)).toBe("sin_firmar");
    expect(firmaParaInstalar("pending_signature", null)).toBe("sin_firmar");
    expect(firmaParaInstalar("cancelled", "2026-12-01T10:00:00Z")).toBe("sin_firmar");
  });
  it("sin estado (sin contrato): nada", () => {
    expect(firmaParaInstalar(null, null)).toBeNull();
  });
});
