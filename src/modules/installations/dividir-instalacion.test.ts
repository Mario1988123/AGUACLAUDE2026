import { describe, expect, it } from "vitest";
import {
  agruparPorDireccion,
  equiposElegibles,
  planDivision,
  puedeDividir,
  resumenGrupo,
  unidadesDeEquipo,
} from "./dividir-instalacion";
import { lineasSinInstalacion } from "@/modules/contracts/instalaciones-por-direccion";

const ITEMS = [
  { id: "a", product_id: "pA", quantity: 1, parent_item_id: null },
  { id: "b", product_id: "pB", quantity: 3, parent_item_id: null },
  { id: "pack", product_id: "pP", quantity: 1, parent_item_id: null },
  { id: "extra", product_id: "pE", quantity: 1, parent_item_id: "pack" },
];

describe("puedeDividir: solo contratos por dirección", () => {
  const base = { multiDireccion: true, reparto: "por_direccion", kind: "normal", status: "unscheduled", items: ITEMS };
  it("se ofrece en una instalación pendiente de un contrato por dirección", () => {
    expect(puedeDividir(base)).toBe(true);
    expect(puedeDividir({ ...base, status: "scheduled" })).toBe(true);
  });
  it("contrato de siempre, interruptor apagado, empezada o un solo equipo: no", () => {
    expect(puedeDividir({ ...base, reparto: null })).toBe(false);
    expect(puedeDividir({ ...base, reparto: "una" })).toBe(false);
    expect(puedeDividir({ ...base, multiDireccion: false })).toBe(false);
    expect(puedeDividir({ ...base, status: "in_progress" })).toBe(false);
    expect(puedeDividir({ ...base, status: "completed" })).toBe(false);
    expect(puedeDividir({ ...base, kind: "free_trial" })).toBe(false);
    expect(puedeDividir({ ...base, items: [ITEMS[0]!] })).toBe(false);
  });
});

describe("planDivision", () => {
  it("los extras de un pack no se eligen sueltos y cuentan con su principal", () => {
    expect(equiposElegibles(ITEMS).map((i) => i.id)).toEqual(["a", "b", "pack"]);
    expect(unidadesDeEquipo(ITEMS)).toBe(5);
  });

  it("mueve una línea entera", () => {
    expect(planDivision(ITEMS, { a: 1 })).toEqual({ ok: true, mover: ["a"], partir: [] });
  });

  it("el pack se mueve con sus extras", () => {
    expect(planDivision(ITEMS, { pack: 1 })).toEqual({ ok: true, mover: ["pack", "extra"], partir: [] });
  });

  it("parte una línea por unidades", () => {
    expect(planDivision(ITEMS, { b: 2 })).toEqual({ ok: true, mover: [], partir: [{ id: "b", quedan: 1, mueven: 2 }] });
  });

  it("no deja la instalación vacía ni acepta nada vacío o raro", () => {
    expect(planDivision(ITEMS, { a: 1, b: 3, pack: 1 }).ok).toBe(false);
    expect(planDivision(ITEMS, {}).ok).toBe(false);
    expect(planDivision(ITEMS, { b: 4 }).ok).toBe(false);
    expect(planDivision(ITEMS, { extra: 1 }).ok).toBe(false);
    expect(planDivision(ITEMS, { otro: 1 }).ok).toBe(false);
    expect(planDivision(ITEMS, { a: 0.5 }).ok).toBe(false);
  });

  it("un pack de varias unidades no se parte", () => {
    const items = [
      { id: "p", product_id: "x", quantity: 2, parent_item_id: null },
      { id: "e", product_id: "y", quantity: 2, parent_item_id: "p" },
      { id: "a", product_id: "z", quantity: 1, parent_item_id: null },
    ];
    expect(planDivision(items, { p: 1 }).ok).toBe(false);
  });
});

describe("agruparPorDireccion", () => {
  it("agrupa las instalaciones por su dirección y cuenta equipos", () => {
    const grupos = agruparPorDireccion(
      [
        { id: "i1", reference_code: "I-1", status: "scheduled", scheduled_at: null, address_id: "x" },
        { id: "i2", reference_code: "I-2", status: "unscheduled", scheduled_at: null, address_id: "y" },
        { id: "i3", reference_code: "I-3", status: "unscheduled", scheduled_at: null, address_id: "x" },
        { id: "i4", reference_code: "I-4", status: "cancelled", scheduled_at: null, address_id: "x" },
      ],
      [
        { installation_id: "i1", id: "1", product_id: "p", quantity: 2 },
        { installation_id: "i2", id: "2", product_id: "p", quantity: 1 },
        { installation_id: "i3", id: "3", product_id: "p", quantity: 1 },
        { installation_id: "i3", id: "4", product_id: "e", quantity: 1, parent_item_id: "3" },
        { installation_id: "i4", id: "5", product_id: "p", quantity: 7 },
      ],
    );
    expect(grupos.map((g) => g.addressId)).toEqual(["x", "y"]);
    expect(resumenGrupo(grupos[0]!)).toBe("3 equipos · 2 instalaciones");
    expect(resumenGrupo(grupos[1]!)).toBe("1 equipo · 1 instalación");
  });
});

describe("lineasSinInstalacion", () => {
  it("las líneas cubiertas por display_order no se repiten", () => {
    const lineas = [
      { id: "l0", display_order: 0 },
      { id: "l1", display_order: 1 },
      { id: "l2", display_order: 2 },
    ];
    expect(lineasSinInstalacion(lineas, [0, 2, 2]).map((l) => l.id)).toEqual(["l1"]);
    expect(lineasSinInstalacion(lineas, [])).toHaveLength(3);
  });
});
