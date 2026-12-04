import { describe, expect, it } from "vitest";
import { ocultarLeadPerdido } from "./visibilidad-perdidos";

const comercial = { is_superadmin: false, roles: ["sales_rep"] };
const admin = { is_superadmin: false, roles: ["company_admin"] };
const director = { is_superadmin: false, roles: ["commercial_director"] };

describe("ocultarLeadPerdido", () => {
  it("el comercial no ve sus leads perdidos o caducados", () => {
    expect(ocultarLeadPerdido("lost", comercial)).toBe(true);
    expect(ocultarLeadPerdido("expired", { is_superadmin: false, roles: ["telemarketer"] })).toBe(true);
  });
  it("el admin, los directores y el superadmin sí", () => {
    expect(ocultarLeadPerdido("lost", admin)).toBe(false);
    expect(ocultarLeadPerdido("lost", director)).toBe(false);
    expect(ocultarLeadPerdido("lost", { is_superadmin: true, roles: [] })).toBe(false);
  });
  it("los leads abiertos los ve todo el que tenga acceso", () => {
    expect(ocultarLeadPerdido("contacted", comercial)).toBe(false);
    expect(ocultarLeadPerdido(null, comercial)).toBe(false);
  });
});
