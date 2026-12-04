import { describe, expect, it } from "vitest";
import {
  avisarFaltaFormaPago,
  esFormaPagoCuotas,
  etiquetaFormaPago,
  faltaFormaPago,
  necesitaFormaPago,
  puedeFijarFormaPago,
} from "./forma-pago";

describe("forma de pago de las cuotas (Mario 2026-12-04)", () => {
  it("solo los contratos con cuota mensual que cobra la empresa la necesitan", () => {
    expect(necesitaFormaPago({ plan_type: "rental", monthly_cents: 3290 })).toBe(true);
    expect(necesitaFormaPago({ plan_type: "renting", monthly_cents: 3290 })).toBe(true);
    expect(necesitaFormaPago({ plan_type: "renting", monthly_cents: 3290, financier_id: "f1" })).toBe(false);
    expect(necesitaFormaPago({ plan_type: "rental", monthly_cents: 0 })).toBe(false);
    expect(necesitaFormaPago({ plan_type: "rental", monthly_cents: null })).toBe(false);
    expect(necesitaFormaPago({ plan_type: "cash", monthly_cents: 3290 })).toBe(false);
    // Sin contrato todavía (asistente): cuenta el plan.
    expect(necesitaFormaPago({ plan_type: "rental" })).toBe(true);
    expect(necesitaFormaPago({ plan_type: null })).toBe(false);
  });

  it("falta si la necesita y no es domiciliación ni transferencia", () => {
    expect(faltaFormaPago({ plan_type: "rental", monthly_cents: 100, payment_method_recurring: null })).toBe(true);
    expect(faltaFormaPago({ plan_type: "rental", monthly_cents: 100, payment_method_recurring: "otra" })).toBe(true);
    expect(faltaFormaPago({ plan_type: "rental", monthly_cents: 100, payment_method_recurring: "transfer" })).toBe(false);
    expect(faltaFormaPago({ plan_type: "cash", payment_method_recurring: null })).toBe(false);
  });

  it("el aviso de la ficha no sale en contratos cerrados", () => {
    const c = { plan_type: "rental", monthly_cents: 100, payment_method_recurring: null };
    expect(avisarFaltaFormaPago({ ...c, status: "active" })).toBe(true);
    expect(avisarFaltaFormaPago({ ...c, status: "draft" })).toBe(true);
    expect(avisarFaltaFormaPago({ ...c, status: "cancelled" })).toBe(false);
    expect(avisarFaltaFormaPago({ ...c, status: "completed" })).toBe(false);
  });

  it("vacía la pone quien edita; puesta, solo administración o dirección", () => {
    expect(puedeFijarFormaPago({ actual: null, esAdminODirector: false, puedeEditarContrato: true })).toBe(true);
    expect(puedeFijarFormaPago({ actual: null, esAdminODirector: false, puedeEditarContrato: false })).toBe(false);
    expect(puedeFijarFormaPago({ actual: "transfer", esAdminODirector: false, puedeEditarContrato: true })).toBe(false);
    expect(puedeFijarFormaPago({ actual: "transfer", esAdminODirector: true, puedeEditarContrato: false })).toBe(true);
  });

  it("valores y etiquetas", () => {
    expect(esFormaPagoCuotas("direct_debit")).toBe(true);
    expect(esFormaPagoCuotas("cash")).toBe(false);
    expect(etiquetaFormaPago("transfer")).toBe("Transferencia");
    expect(etiquetaFormaPago(null)).toBe("Sin indicar");
  });
});
