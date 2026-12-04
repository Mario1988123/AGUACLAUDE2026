import { describe, expect, it } from "vitest";
import {
  agruparModulos,
  categoriasAClonar,
  modulosElegidosAlta,
  tipoEquipoCategoriaGlobal,
  enlacesPadre,
  leerPlantilla,
  modulosAActivar,
  type CategoriaGlobal,
  type ModuloCatalogo,
} from "./plantilla-sector";

const CATALOGO: ModuloCatalogo[] = [
  { key: "settings", default_active: true, is_core: true },
  { key: "leads", default_active: true, is_core: false },
  { key: "maintenance", default_active: true, is_core: false },
  { key: "invoicing", default_active: true, is_core: false },
  { key: "social_media", default_active: true, is_core: false },
  { key: "time_tracking", default_active: false, is_core: false },
];

describe("leerPlantilla", () => {
  it("solo «blanco» es en blanco; lo demás, la recomendada", () => {
    expect(leerPlantilla("blanco")).toBe("blanco");
    expect(leerPlantilla("agua")).toBe("agua");
    expect(leerPlantilla(undefined)).toBe("agua");
    expect(leerPlantilla("otra")).toBe("agua");
  });
});

describe("modulosAActivar", () => {
  it("agua: core + recomendados, sin facturas ni RRSS aunque vengan por defecto", () => {
    expect(modulosAActivar(CATALOGO, "agua")).toEqual(["settings", "leads", "maintenance"]);
  });
  it("blanco: como antes, core + default_active", () => {
    expect(modulosAActivar(CATALOGO, "blanco")).toEqual(["settings", "leads", "maintenance", "invoicing", "social_media"]);
  });
  it("no se inventa módulos que no están en el catálogo", () => {
    expect(modulosAActivar([{ key: "settings", default_active: true, is_core: true }], "agua")).toEqual(["settings"]);
  });
});

const g = (over: Partial<CategoriaGlobal> & { id: string; key: string }): CategoriaGlobal => ({
  parent_key: null,
  name_es: over.key,
  default_kind: "equipment",
  icon: null,
  sort_order: 0,
  is_active: true,
  ...over,
});

const GLOBALES: CategoriaGlobal[] = [
  g({ id: "g1", key: "osmosis", name_es: "Ósmosis inversa", sort_order: 10 }),
  g({ id: "g2", key: "osmosis_compact", parent_key: "osmosis", name_es: "Ósmosis compacta", sort_order: 12 }),
  g({ id: "g3", key: "softeners", name_es: "Descalcificadores", sort_order: 20 }),
  g({ id: "g4", key: "old", name_es: "Vieja", sort_order: 5, is_active: false }),
  g({ id: "g5", key: "dup", name_es: "descalcificadores", sort_order: 30 }),
];

describe("categoriasAClonar", () => {
  it("empresa vacía: todas las activas, sin nombres repetidos, por orden", () => {
    expect(categoriasAClonar(GLOBALES, []).map((c) => c.key)).toEqual(["osmosis", "osmosis_compact", "softeners"]);
  });
  it("idempotente: no repite las ya clonadas ni las que ya existen por nombre (sin tildes ni mayúsculas)", () => {
    const existentes = [
      { id: "l1", name: "Ósmosis inversa", cloned_from_global_id: "g1" },
      { id: "l2", name: "OSMOSIS COMPACTA", cloned_from_global_id: null },
    ];
    expect(categoriasAClonar(GLOBALES, existentes).map((c) => c.key)).toEqual(["softeners"]);
    const todas = categoriasAClonar(GLOBALES, []).map((c, i) => ({
      id: `x${i}`,
      name: c.name_es,
      cloned_from_global_id: c.id,
    }));
    expect(categoriasAClonar(GLOBALES, todas)).toEqual([]);
  });
});

describe("enlacesPadre", () => {
  it("enlaza la subcategoría con el padre local y no pisa un padre ya puesto", () => {
    const locales = [
      { id: "l1", cloned_from_global_id: "g1", parent_id: null },
      { id: "l2", cloned_from_global_id: "g2", parent_id: null },
      { id: "l3", cloned_from_global_id: "g3", parent_id: null },
    ];
    expect(enlacesPadre(GLOBALES, locales)).toEqual([{ id: "l2", parent_id: "l1" }]);
    expect(enlacesPadre(GLOBALES, [{ ...locales[0]! }, { ...locales[1]!, parent_id: "otro" }])).toEqual([]);
  });
  it("sin el padre clonado no enlaza nada", () => {
    expect(enlacesPadre(GLOBALES, [{ id: "l2", cloned_from_global_id: "g2", parent_id: null }])).toEqual([]);
  });
});

describe("modulosElegidosAlta", () => {
  it("guarda exactamente lo marcado + los core, aunque un core venga desmarcado", () => {
    expect(modulosElegidosAlta(CATALOGO, ["time_tracking", "leads"])).toEqual(["settings", "leads", "time_tracking"]);
  });
  it("ignora claves que no existen en el catálogo y no repite", () => {
    expect(modulosElegidosAlta(CATALOGO, ["inventado", "leads", "leads"])).toEqual(["settings", "leads"]);
  });
  it("nada marcado = solo los core", () => {
    expect(modulosElegidosAlta(CATALOGO, [])).toEqual(["settings"]);
  });
});

describe("agruparModulos", () => {
  it("core en Base, conocidos en su grupo, desconocidos en Otros, sin grupos vacíos", () => {
    const grupos = agruparModulos([...CATALOGO, { key: "nuevo_x", default_active: false, is_core: false }]);
    const por = Object.fromEntries(grupos.map((g) => [g.grupo, g.modulos.map((m) => m.key)]));
    expect(por.base).toEqual(["settings"]);
    expect(por.comercial).toEqual(["leads"]);
    expect(por.tecnico_stock).toEqual(["maintenance"]);
    expect(por.venta_cobro).toEqual(["invoicing"]);
    expect(por.equipo).toEqual(["time_tracking"]);
    expect(por.otros).toEqual(["social_media", "nuevo_x"]);
    expect(grupos.every((g) => g.modulos.length > 0)).toBe(true);
  });
});

describe("tipoEquipoCategoriaGlobal", () => {
  const G = [
    { key: "osmosis", parent_key: null },
    { key: "osmosis_compact", parent_key: "osmosis" },
    { key: "uf_x", parent_key: "osmosis" },
    { key: "dispensers", parent_key: null },
    { key: "horeca", parent_key: null },
    { key: "filters", parent_key: null },
    { key: "uv", parent_key: "filters" },
    { key: "softeners", parent_key: null },
  ];
  const t = (key: string) => tipoEquipoCategoriaGlobal(G.find((x) => x.key === key)!, G);
  it("ósmosis y sus hijas → osmosis", () => {
    expect(t("osmosis")).toBe("osmosis");
    expect(t("osmosis_compact")).toBe("osmosis");
    expect(t("uf_x")).toBe("osmosis");
  });
  it("dispensadores → fuente; horeca → horeca", () => {
    expect(t("dispensers")).toBe("fuente");
    expect(t("horeca")).toBe("horeca");
  });
  it("el resto sin tipo", () => {
    expect(t("filters")).toBeNull();
    expect(t("uv")).toBeNull();
    expect(t("softeners")).toBeNull();
    expect(tipoEquipoCategoriaGlobal({ key: "Grifos", parent_key: null })).toBeNull();
  });
});
