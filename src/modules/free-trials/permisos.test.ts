import { describe, expect, it } from "vitest";
import {
  idPruebaDeRuta,
  pruebaAsignadaATecnico,
  puedeAgendarPrueba,
  puedeInstalarPrueba,
} from "./permisos";

const s = (roles: string[], is_superadmin = false) => ({ roles, is_superadmin });

describe("quién agenda la prueba y asigna instalador", () => {
  it("el admin y el director técnico sí", () => {
    expect(puedeAgendarPrueba(s(["company_admin"]))).toBe(true);
    expect(puedeAgendarPrueba(s(["technical_director"]))).toBe(true);
    expect(puedeAgendarPrueba(s([], true))).toBe(true);
  });

  it("el comercial, el director comercial y el técnico no", () => {
    expect(puedeAgendarPrueba(s(["sales_rep"]))).toBe(false);
    expect(puedeAgendarPrueba(s(["commercial_director"]))).toBe(false);
    expect(puedeAgendarPrueba(s(["telemarketer"]))).toBe(false);
    expect(puedeAgendarPrueba(s(["installer"]))).toBe(false);
  });
});

describe("D1 · el técnico puro abre solo la ficha de su prueba", () => {
  const id = "0b9e3a52-1f0c-4c8e-9a3d-2b6f1e7c9d10";
  it("reconoce solo la ficha exacta", () => {
    expect(idPruebaDeRuta(`/pruebas-gratuitas/${id}`)).toBe(id);
    expect(idPruebaDeRuta(`/pruebas-gratuitas/${id}/`)).toBe(id);
    expect(idPruebaDeRuta("/pruebas-gratuitas/nueva")).toBeNull();
    expect(idPruebaDeRuta("/pruebas-gratuitas")).toBeNull();
    expect(idPruebaDeRuta(`/pruebas-gratuitas/${id}/editar`)).toBeNull();
  });
  it("es suya si está asignado en la prueba o en su orden", () => {
    expect(pruebaAsignadaATecnico("u1", "u1", [])).toBe(true);
    expect(pruebaAsignadaATecnico("u1", null, [null, "u1"])).toBe(true);
    expect(pruebaAsignadaATecnico("u1", "u2", ["u3"])).toBe(false);
    expect(pruebaAsignadaATecnico("u1", null, [])).toBe(false);
  });
  it("el técnico asignado puede instalar; el ajeno no", () => {
    const tec = { roles: ["installer"], is_superadmin: false, user_id: "u1" };
    expect(puedeInstalarPrueba(tec, "u1")).toBe(true);
    expect(puedeInstalarPrueba(tec, "u2")).toBe(false);
  });
});
