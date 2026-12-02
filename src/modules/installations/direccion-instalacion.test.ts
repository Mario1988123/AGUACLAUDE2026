import { describe, expect, it } from "vitest";
import { elegirDireccionInstalacion, textoDireccionCorta } from "./direccion-instalacion";

const d = (id: string, is_primary = false, created_at = "2026-01-01") => ({
  id,
  is_primary,
  street: "Calle Mayor",
  street_number: "3",
  city: "Madrid",
  created_at,
});

describe("dirección por defecto de una instalación", () => {
  it("manda la del contrato si es del cliente", () => {
    expect(
      elegirDireccionInstalacion({ direccionContratoId: "b", direcciones: [d("a", true), d("b")] }),
    ).toBe("b");
  });
  it("sin dirección de contrato, la principal", () => {
    expect(
      elegirDireccionInstalacion({ direccionContratoId: null, direcciones: [d("a"), d("b", true)] }),
    ).toBe("b");
  });
  it("la del contrato borrada o ajena → la principal", () => {
    expect(
      elegirDireccionInstalacion({ direccionContratoId: "x", direcciones: [d("a", true)] }),
    ).toBe("a");
  });
  it("sin principal, la más antigua; sin ninguna, null", () => {
    expect(
      elegirDireccionInstalacion({
        direccionContratoId: null,
        direcciones: [d("n", false, "2026-05-01"), d("v", false, "2025-01-01")],
      }),
    ).toBe("v");
    expect(elegirDireccionInstalacion({ direccionContratoId: null, direcciones: [] })).toBeNull();
  });
  it("texto corto", () => {
    expect(textoDireccionCorta({ ...d("a"), floor: "2º", door: "B" })).toBe("Calle Mayor 3, 2º B · Madrid");
  });
});
