import { describe, expect, it } from "vitest";
import { sanearMensajeError } from "./sanear";

describe("sanearMensajeError", () => {
  it("quita el nombre del cliente y el del comercial del aviso de duplicado", () => {
    expect(
      sanearMensajeError('No se pudo crear — Duplicado: email ya registrado en cliente "Ana Pérez" (asignado a Luis Gómez)'),
    ).toBe('No se pudo crear — Duplicado: email ya registrado en cliente "…" (asignado a …)');
  });

  it("quita los nombres de los avisos de duplicado nuevos (A6)", () => {
    expect(
      sanearMensajeError('Duplicado: ese email ya está en el cliente "Ana Pérez" (lo lleva Luis Gómez). Ábrelo desde el aviso «Ya existe».'),
    ).toBe('Duplicado: ese email ya está en el cliente "…" (lo lleva …). Ábrelo desde el aviso «…».');
    expect(sanearMensajeError("Duplicado: ese teléfono ya está en un lead que lleva otro comercial (Luis Gómez).")).toBe(
      "Duplicado: ese teléfono ya está en un lead que lleva otro comercial (…).",
    );
  });

  it("quita correos, teléfonos, DNI e IBAN", () => {
    const m = sanearMensajeError(
      "Fallo con ana@ej.es, tel +34 600 123 456, DNI 12345678Z, cuenta ES91 2100 0418 4502 0005 1332",
    );
    expect(m).toBe("Fallo con [correo], tel [teléfono], DNI [documento], cuenta [IBAN]");
  });

  it("un móvil sin espacios es teléfono, no documento", () => {
    expect(sanearMensajeError("Teléfono 600123456 inválido")).toBe("Teléfono [teléfono] inválido");
  });

  it("respeta los mensajes técnicos sin datos personales", () => {
    const m = "No se pudo guardar: duplicate key value violates unique constraint";
    expect(sanearMensajeError(m)).toBe(m);
  });

  it("tapa comillas españolas", () => {
    expect(sanearMensajeError("Producto «Osmosis X» sin stock")).toBe("Producto «…» sin stock");
  });
});
