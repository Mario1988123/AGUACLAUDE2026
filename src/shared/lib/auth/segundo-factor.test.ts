import { describe, expect, it } from "vitest";
import { decidirSegundoFactor, siguienteSeguro, tieneFactorVerificado } from "./segundo-factor";

const verificado = [{ status: "verified", factor_type: "totp" }];
const sinVerificar = [{ status: "unverified", factor_type: "totp" }];

describe("decidirSegundoFactor", () => {
  it("con factor verificado exige aal2", () => {
    expect(decidirSegundoFactor({ factores: verificado, aal: "aal1", isSuperadmin: false, obligatorioSuperadmin: false })).toBe("verificar");
    expect(decidirSegundoFactor({ factores: verificado, aal: undefined, isSuperadmin: false, obligatorioSuperadmin: false })).toBe("verificar");
    expect(decidirSegundoFactor({ factores: verificado, aal: "aal2", isSuperadmin: true, obligatorioSuperadmin: true })).toBe("ok");
  });

  it("un factor a medio dar de alta no cuenta", () => {
    expect(tieneFactorVerificado(sinVerificar)).toBe(false);
    expect(decidirSegundoFactor({ factores: sinVerificar, aal: "aal1", isSuperadmin: false, obligatorioSuperadmin: true })).toBe("ok");
  });

  it("superadmin sin factor: solo se le obliga si está activada la variable", () => {
    expect(decidirSegundoFactor({ factores: [], aal: "aal1", isSuperadmin: true, obligatorioSuperadmin: false })).toBe("ok");
    expect(decidirSegundoFactor({ factores: null, aal: "aal1", isSuperadmin: true, obligatorioSuperadmin: true })).toBe("dar_de_alta");
  });

  it("al resto (admin incluido) nunca se le obliga", () => {
    expect(decidirSegundoFactor({ factores: [], aal: "aal1", isSuperadmin: false, obligatorioSuperadmin: true })).toBe("ok");
  });
});

describe("siguienteSeguro", () => {
  it("solo deja rutas internas", () => {
    expect(siguienteSeguro("/clientes/1")).toBe("/clientes/1");
    expect(siguienteSeguro("//evil.com")).toBe("/");
    expect(siguienteSeguro("/\\evil.com")).toBe("/");
    expect(siguienteSeguro("https://evil.com")).toBe("/");
    expect(siguienteSeguro(null)).toBe("/");
  });
});
