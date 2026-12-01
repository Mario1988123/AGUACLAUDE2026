import { describe, expect, it } from "vitest";
import { esColumnaQueFalta, puedeEditarDisponibilidadContrato } from "./disponibilidad-contrato";

describe("puedeEditarDisponibilidadContrato", () => {
  it("sin firmar: quien ve el contrato puede cambiarla (como la preferencia clásica)", () => {
    for (const status of ["draft", "pending_data", "pending_signature"]) {
      expect(puedeEditarDisponibilidadContrato({ status, roles: ["sales_rep"] })).toBe(true);
    }
  });

  it("firmado o activo: solo admin, dirección comercial o técnica, o superadmin", () => {
    expect(puedeEditarDisponibilidadContrato({ status: "signed", roles: ["sales_rep"] })).toBe(false);
    expect(puedeEditarDisponibilidadContrato({ status: "signed", roles: null })).toBe(false);
    expect(puedeEditarDisponibilidadContrato({ status: "signed", roles: ["company_admin"] })).toBe(true);
    expect(puedeEditarDisponibilidadContrato({ status: "active", roles: ["technical_director"] })).toBe(true);
    expect(puedeEditarDisponibilidadContrato({ status: "signed", roles: ["commercial_director"] })).toBe(true);
    expect(puedeEditarDisponibilidadContrato({ status: "signed", roles: [], is_superadmin: true })).toBe(true);
  });

  it("cancelado: nadie", () => {
    expect(puedeEditarDisponibilidadContrato({ status: "cancelled", roles: ["company_admin"], is_superadmin: true })).toBe(false);
  });
});

describe("esColumnaQueFalta", () => {
  it("reconoce los mensajes de columna inexistente de Postgres y PostgREST", () => {
    expect(esColumnaQueFalta("column contracts.disponibilidad does not exist")).toBe(true);
    expect(
      esColumnaQueFalta("Could not find the 'disponibilidad' column of 'contracts' in the schema cache"),
    ).toBe(true);
  });

  it("no confunde otros errores", () => {
    expect(esColumnaQueFalta(null)).toBe(false);
    expect(esColumnaQueFalta("")).toBe(false);
    expect(esColumnaQueFalta("permission denied for table contracts")).toBe(false);
    expect(esColumnaQueFalta("column contracts.otra_cosa does not exist")).toBe(false);
    expect(esColumnaQueFalta('new row violates check constraint "contracts_disponibilidad_forma"')).toBe(false);
  });
});
