import { describe, expect, it } from "vitest";
import { direccionDeLineas, elegirDireccionInstalacion, textoDireccionCorta } from "./direccion-instalacion";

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

describe("dirección que sale de las líneas del contrato (I1)", () => {
  const l = (dir: string | null, display_order = 0) => ({ installation_address_id: dir, display_order });
  it("sin direcciones por línea → null (manda la principal, como siempre)", () => {
    expect(direccionDeLineas([l(null), l(null, 1)], "A")).toBeNull();
    expect(direccionDeLineas([], "A")).toBeNull();
  });
  it("todas las líneas en B → B aunque la principal sea A", () => {
    expect(direccionDeLineas([l("B"), l("B", 1)], "A")).toBe("B");
  });
  it("varias: la más repetida; la línea sin dirección vota la principal", () => {
    expect(direccionDeLineas([l("B"), l("C", 1), l("C", 2)], "A")).toBe("C");
    expect(direccionDeLineas([l(null), l(null, 1), l("B", 2)], "A")).toBe("A");
  });
  it("empate → la de la primera línea por display_order", () => {
    expect(direccionDeLineas([l("C", 1), l("B", 0)], "A")).toBe("B");
    expect(direccionDeLineas([l("B", 0), l(null, 1)], "A")).toBe("B");
  });
  it("con la elección final, una dirección ajena no se usa", () => {
    const dirs = [d("A", true), d("B")];
    expect(elegirDireccionInstalacion({ direccionContratoId: direccionDeLineas([l("B")], "A"), direcciones: dirs })).toBe("B");
    expect(elegirDireccionInstalacion({ direccionContratoId: direccionDeLineas([l("X")], "A"), direcciones: dirs })).toBe("A");
  });
});
