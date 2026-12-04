import { describe, expect, it } from "vitest";
import {
  diasDesde,
  encajaZona,
  filtrarBolsa,
  leerFiltrosBolsa,
  puedeQuedarseLeads,
  puedeRepartirBolsa,
  repartirPorTurnos,
  resumenReparto,
  type LeadBolsa,
} from "./bolsa-logica";

const ahora = new Date("2026-12-04T10:00:00Z");
const hace = (d: number) => new Date(ahora.getTime() - d * 86_400_000).toISOString();

function lead(p: Partial<LeadBolsa>): LeadBolsa {
  return {
    id: p.id ?? "l1",
    nombre: "Ana",
    origen: "web",
    origen_nombre: "Web",
    created_at: hace(1),
    status: "new",
    codigo_postal: "28001",
    poblacion: "Madrid",
    provincia: "Madrid",
    ...p,
  };
}

describe("bolsa de leads: filtros", () => {
  it("zona numérica = prefijo de código postal", () => {
    expect(encajaZona(lead({ codigo_postal: "28001" }), "28")).toBe(true);
    expect(encajaZona(lead({ codigo_postal: "08001" }), "28")).toBe(false);
    expect(encajaZona(lead({ codigo_postal: null }), "28")).toBe(false);
  });

  it("zona de texto busca en población y provincia sin tildes ni mayúsculas", () => {
    expect(encajaZona(lead({ poblacion: "Móstoles", provincia: "Madrid" }), "mostoles")).toBe(true);
    expect(encajaZona(lead({ poblacion: "Getafe", provincia: "Madrid" }), "MADRID")).toBe(true);
    expect(encajaZona(lead({ poblacion: "Sevilla", provincia: "Sevilla" }), "madrid")).toBe(false);
  });

  it("combina zona, origen y antigüedad", () => {
    const leads = [
      lead({ id: "a", created_at: hace(40), origen: "web" }),
      lead({ id: "b", created_at: hace(2), origen: "web" }),
      lead({ id: "c", created_at: hace(40), origen: "referral" }),
      lead({ id: "d", created_at: hace(40), origen: "web", codigo_postal: "41001", poblacion: "Sevilla", provincia: "Sevilla" }),
    ];
    const r = filtrarBolsa(leads, { zona: "28", origen: "web", dias_min: 30 }, ahora);
    expect(r.map((l) => l.id)).toEqual(["a"]);
    expect(filtrarBolsa(leads, {}, ahora)).toHaveLength(4);
    expect(filtrarBolsa(leads, { dias_max: 7 }, ahora).map((l) => l.id)).toEqual(["b"]);
  });

  it("lee filtros de la URL sin fiarse", () => {
    expect(leerFiltrosBolsa({ zona: "  28 ", dias_min: "30" })).toEqual({ zona: "28", origen: null, dias_min: 30, dias_max: null });
    expect(leerFiltrosBolsa({ dias_min: "-3" }).dias_min).toBeNull();
    expect(leerFiltrosBolsa({ dias_min: "abc" }).dias_min).toBeNull();
  });

  it("días desde el alta", () => {
    expect(diasDesde(hace(3), ahora)).toBe(3);
    expect(diasDesde("no es fecha", ahora)).toBe(0);
  });
});

describe("bolsa de leads: reparto por turnos", () => {
  it("reparte en orden y vuelve a empezar", () => {
    const r = repartirPorTurnos(["1", "2", "3", "4", "5"], ["ana", "luis"]);
    expect(r.get("ana")).toEqual(["1", "3", "5"]);
    expect(r.get("luis")).toEqual(["2", "4"]);
  });

  it("un solo comercial se lo lleva todo; sin comerciales no reparte", () => {
    expect(repartirPorTurnos(["1", "2"], ["ana"]).get("ana")).toEqual(["1", "2"]);
    expect(repartirPorTurnos(["1"], []).size).toBe(0);
  });

  it("ignora leads y comerciales repetidos", () => {
    const r = repartirPorTurnos(["1", "1", "2"], ["ana", "ana", "luis"]);
    expect(r.get("ana")).toEqual(["1"]);
    expect(r.get("luis")).toEqual(["2"]);
  });

  it("resumen legible", () => {
    const r = repartirPorTurnos(["1", "2", "3"], ["ana", "luis"]);
    expect(resumenReparto(r, new Map([["ana", "Ana"], ["luis", "Luis"]]))).toBe("2 a Ana, 1 a Luis");
  });
});

describe("bolsa de leads: permisos", () => {
  const s = (roles: string[], is_superadmin = false) => ({ roles, is_superadmin });
  it("reparten admin, superadmin y director comercial", () => {
    expect(puedeRepartirBolsa(s(["company_admin"]))).toBe(true);
    expect(puedeRepartirBolsa(s([], true))).toBe(true);
    expect(puedeRepartirBolsa(s(["commercial_director"]))).toBe(true);
    expect(puedeRepartirBolsa(s(["sales_rep"]))).toBe(false);
    expect(puedeRepartirBolsa(s(["technical_director"]))).toBe(false);
  });

  it("«Me lo quedo» solo con la empresa en autoservicio y rol comercial", () => {
    expect(puedeQuedarseLeads(s(["sales_rep"]), false)).toBe(false);
    expect(puedeQuedarseLeads(s(["sales_rep"]), true)).toBe(true);
    expect(puedeQuedarseLeads(s(["installer"]), true)).toBe(false);
  });
});
