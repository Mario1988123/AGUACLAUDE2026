import { describe, expect, it } from "vitest";
import {
  cobroConfirmado,
  esConceptoFianza,
  esConceptoPagoContado,
  estadoPagoContratoTrasRechazo,
  motivoNoPuedeValidarPropio,
  motivoNoRechazable,
} from "./reglas-cobro";

describe("I1 · esConceptoFianza", () => {
  it("reconoce fianzas, devoluciones y retenciones (con o sin tilde)", () => {
    expect(esConceptoFianza("Fianza · Senda")).toBe(true);
    expect(esConceptoFianza("Fianza · Senda · C-2026-0002")).toBe(true);
    expect(esConceptoFianza("FIANZA")).toBe(true);
    expect(esConceptoFianza("Devolución fianza")).toBe(true);
    expect(esConceptoFianza("Retención fianza (penalización)")).toBe(true);
  });
  it("no confunde ventas ni cuotas", () => {
    expect(esConceptoFianza("Pago contado")).toBe(false);
    expect(esConceptoFianza("Cuota mensual 2026-10")).toBe(false);
    expect(esConceptoFianza("Instalación · Senda")).toBe(false);
    expect(esConceptoFianza(null)).toBe(false);
  });
});

describe("I2 · esConceptoPagoContado", () => {
  it("solo el cobro de la venta al contado", () => {
    expect(esConceptoPagoContado("Pago contado")).toBe(true);
    expect(esConceptoPagoContado("pago contado · C-2026-0001")).toBe(true);
    expect(esConceptoPagoContado("Instalación · Senda")).toBe(false);
    expect(esConceptoPagoContado("1ª cuota · Senda")).toBe(false);
  });
});

describe("I5 · rechazar cobro", () => {
  it("solo desde cobrado o pendiente de liquidar", () => {
    expect(motivoNoRechazable("collected")).toBeNull();
    expect(motivoNoRechazable("pending_settlement")).toBeNull();
  });
  it("nunca un cobro validado o liquidado", () => {
    expect(motivoNoRechazable("validated")).toMatch(/validado o liquidado/);
    expect(motivoNoRechazable("settled")).toMatch(/validado o liquidado/);
  });
  it("ni uno sin cobrar, rechazado o cancelado", () => {
    expect(motivoNoRechazable("pending")).toMatch(/cancélalo/);
    expect(motivoNoRechazable("rejected")).toMatch(/ya está rechazado/);
    expect(motivoNoRechazable("cancelled")).not.toBeNull();
  });
  it("el pago del contrato cobrado vuelve a pendiente; el resto no se toca", () => {
    expect(estadoPagoContratoTrasRechazo("collected_pending_validation")).toBe("pending");
    expect(estadoPagoContratoTrasRechazo("validated")).toBeNull();
    expect(estadoPagoContratoTrasRechazo("pending")).toBeNull();
    expect(estadoPagoContratoTrasRechazo("cancelled")).toBeNull();
    expect(estadoPagoContratoTrasRechazo(null)).toBeNull();
  });
});

describe("I6 · cobroConfirmado", () => {
  it("solo validado o liquidado paga una factura", () => {
    expect(cobroConfirmado("validated")).toBe(true);
    expect(cobroConfirmado("settled")).toBe(true);
    expect(cobroConfirmado("collected")).toBe(false);
    expect(cobroConfirmado("pending_settlement")).toBe(false);
    expect(cobroConfirmado("pending")).toBe(false);
  });
});

describe("M4 · validar el propio cobro", () => {
  it("el director no valida su propio cobro", () => {
    expect(motivoNoPuedeValidarPropio({ esAdmin: false, cobradorId: "u1", usuarioId: "u1" })).toMatch(/has hecho tú/);
  });
  it("el director sí valida el de otro", () => {
    expect(motivoNoPuedeValidarPropio({ esAdmin: false, cobradorId: "u2", usuarioId: "u1" })).toBeNull();
    expect(motivoNoPuedeValidarPropio({ esAdmin: false, cobradorId: null, usuarioId: "u1" })).toBeNull();
  });
  it("el administrador puede validar el suyo", () => {
    expect(motivoNoPuedeValidarPropio({ esAdmin: true, cobradorId: "u1", usuarioId: "u1" })).toBeNull();
  });
});
