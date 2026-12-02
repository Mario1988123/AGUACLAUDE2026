import { describe, expect, it } from "vitest";
import { cobroGestionado, cobrosPendientesAlCerrar, eurosCierre, pagoSinCobrarAlCerrar } from "./cobros-gestionados";

describe("guarda 7 · paso 3 de la instalación", () => {
  it("igual que antes: cobrado o al instalar pasa; pendiente a la firma no", () => {
    expect(cobroGestionado({ status: "validated", moment: "on_signature", method: "cash" })).toBe(true);
    expect(cobroGestionado({ status: "pending", moment: "on_installation", method: "cash" })).toBe(true);
    expect(cobroGestionado({ status: "pending", moment: "on_signature", method: "transfer" })).toBe(false);
  });
  it("domiciliado no bloquea al técnico", () => {
    expect(cobroGestionado({ status: "pending", moment: "on_signature", method: "direct_debit" })).toBe(true);
  });
});

describe("cierre de la instalación · «Te vas sin cobrar»", () => {
  const pago = (o: Partial<Parameters<typeof pagoSinCobrarAlCerrar>[0]> = {}) => ({
    id: "p",
    status: "pending",
    method: "cash",
    moment: "on_installation",
    amount_cents: 5000,
    cobrar_en_oficina: false,
    ...o,
  });
  it("un pago al instalar sin cobrar cuenta (antes pasaba como gestionado)", () => {
    expect(pagoSinCobrarAlCerrar(pago())).toBe(true);
    expect(pagoSinCobrarAlCerrar(pago({ moment: "on_signature", method: "transfer" }))).toBe(true);
  });
  it("cobrados, domiciliados, cuotas, devoluciones y los de oficina no cuentan", () => {
    expect(pagoSinCobrarAlCerrar(pago({ status: "collected_pending_validation" }))).toBe(false);
    expect(pagoSinCobrarAlCerrar(pago({ status: "validated" }))).toBe(false);
    expect(pagoSinCobrarAlCerrar(pago({ method: "direct_debit" }))).toBe(false);
    expect(pagoSinCobrarAlCerrar(pago({ moment: "periodic" }))).toBe(false);
    expect(pagoSinCobrarAlCerrar(pago({ amount_cents: 0 }))).toBe(false);
    expect(pagoSinCobrarAlCerrar(pago({ cobrar_en_oficina: true }))).toBe(false);
  });
  it("solo cierra si lo que queda va a la oficina", () => {
    const pagos = [pago({ id: "a" }), pago({ id: "b", amount_cents: 1250 }), pago({ id: "c", status: "validated" })];
    const r = cobrosPendientesAlCerrar(pagos);
    expect(r.pendientes.map((p) => p.id)).toEqual(["a", "b"]);
    expect(r.centsPendientes).toBe(6250);
    expect(cobrosPendientesAlCerrar(pagos, ["a"]).restantes.map((p) => p.id)).toEqual(["b"]);
    expect(cobrosPendientesAlCerrar(pagos, ["a", "b"]).restantes).toEqual([]);
  });
  it("importe legible", () => {
    expect(eurosCierre(6250)).toBe("62,50 €");
  });
});
