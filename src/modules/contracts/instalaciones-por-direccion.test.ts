import { describe, expect, it } from "vitest";
import {
  sinDireccionesAjenas,
  columnaLineaPago,
  creaVariasInstalaciones,
  gruposDeInstalacion,
  hayOtraInstalacionCompletada,
  leerRepartoInstalacion,
  lineasConUnidadesPendientes,
  ofreceAlcanceCobro,
  pagosDelAlcance,
  quedaOtraInstalacionAbierta,
} from "./instalaciones-por-direccion";

const L = (id: string, orden: number, dir: string | null, padre: string | null = null) => ({
  id,
  display_order: orden,
  installation_address_id: dir,
  parent_item_id: padre,
});

describe("reparto_instalacion", () => {
  it("nulo, 'una' o raro = una sola instalación (lo de siempre)", () => {
    expect(leerRepartoInstalacion(null)).toBe("una");
    expect(leerRepartoInstalacion(undefined)).toBe("una");
    expect(leerRepartoInstalacion("una")).toBe("una");
    expect(leerRepartoInstalacion("x")).toBe("una");
    expect(leerRepartoInstalacion("por_direccion")).toBe("por_direccion");
  });

  it("solo 'por_direccion' con dos o más grupos crea varias", () => {
    expect(creaVariasInstalaciones("una", 3)).toBe(false);
    expect(creaVariasInstalaciones("por_direccion", 1)).toBe(false);
    expect(creaVariasInstalaciones("por_direccion", 2)).toBe(true);
  });
});

describe("gruposDeInstalacion", () => {
  it("todo a la principal = un solo grupo", () => {
    const g = gruposDeInstalacion([L("a", 0, null), L("b", 1, null)], "pri");
    expect(g).toHaveLength(1);
    expect(g[0]!.addressId).toBe("pri");
    expect(g[0]!.lineas.map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("la principal explícita cuenta como la principal", () => {
    expect(gruposDeInstalacion([L("a", 0, null), L("b", 1, "pri")], "pri")).toHaveLength(1);
  });

  it("dos direcciones: la principal primero y el pack no se parte", () => {
    const g = gruposDeInstalacion(
      [L("x", 0, "seg"), L("x-extra", 1, null, "x"), L("a", 2, null)],
      "pri",
    );
    expect(g.map((x) => x.addressId)).toEqual(["pri", "seg"]);
    expect(g[0]!.lineas.map((l) => l.id)).toEqual(["a"]);
    expect(g[1]!.lineas.map((l) => l.id)).toEqual(["x", "x-extra"]);
  });

  it("cliente sin direcciones: grupo con dirección nula", () => {
    const g = gruposDeInstalacion([L("a", 0, null), L("b", 1, "seg")], null);
    expect(g.map((x) => x.addressId)).toEqual([null, "seg"]);
  });
});

describe("varias instalaciones del mismo contrato", () => {
  const una = [{ id: "i1", kind: "normal", status: "in_progress" }];
  it("con una sola instalación las guardas nunca se cumplen", () => {
    expect(hayOtraInstalacionCompletada(una, "i1")).toBe(false);
    expect(quedaOtraInstalacionAbierta(una, "i1")).toBe(false);
  });

  it("la segunda no reactiva si la primera ya está completada", () => {
    const filas = [
      { id: "i1", kind: "normal", status: "completed" },
      { id: "i2", kind: "normal", status: "in_progress" },
    ];
    expect(hayOtraInstalacionCompletada(filas, "i2")).toBe(true);
    expect(hayOtraInstalacionCompletada(filas, "i1")).toBe(false);
  });

  it("reservas: quedan si hay otra normal sin cerrar; las canceladas y otros tipos no cuentan", () => {
    const filas = [
      { id: "i1", kind: "normal", status: "in_progress" },
      { id: "i2", kind: "normal", status: "scheduled" },
      { id: "i3", kind: "normal", status: "cancelled" },
      { id: "i4", kind: "uninstall", status: "scheduled" },
    ];
    expect(quedaOtraInstalacionAbierta(filas, "i1")).toBe(true);
    expect(quedaOtraInstalacionAbierta(filas.filter((f) => f.id !== "i2"), "i1")).toBe(false);
  });
});

describe("cobro por instalación", () => {
  const pagos = [
    { id: "contado", contract_item_id: null },
    { id: "fianza-a", contract_item_id: "a" },
    { id: "fianza-b", contract_item_id: "b" },
  ];

  it("sin datos de reparto o con «Todo»: todos los pagos, como hoy", () => {
    expect(pagosDelAlcance(pagos, null, "esta")).toBe(pagos);
    expect(pagosDelAlcance(pagos, new Set(["a"]), "todo")).toBe(pagos);
  });

  it("«Solo lo de esta instalación»: solo los de sus líneas; lo general queda en «Todo»", () => {
    expect(pagosDelAlcance(pagos, new Set(["a"]), "esta").map((p) => p.id)).toEqual(["fianza-a"]);
  });

  it("solo se ofrece con por_direccion, otra abierta y pagos atados a línea", () => {
    expect(ofreceAlcanceCobro({ reparto: "por_direccion", quedaOtraAbierta: true, pagos })).toBe(true);
    expect(ofreceAlcanceCobro({ reparto: "una", quedaOtraAbierta: true, pagos })).toBe(false);
    // La última instalación: todo obligatorio, como hoy.
    expect(ofreceAlcanceCobro({ reparto: "por_direccion", quedaOtraAbierta: false, pagos })).toBe(false);
    expect(
      ofreceAlcanceCobro({ reparto: "por_direccion", quedaOtraAbierta: true, pagos: [{ id: "c", contract_item_id: null }] }),
    ).toBe(false);
  });

  it("al generar el contrato, sin direcciones el pago no lleva la clave (insert de siempre)", () => {
    const lineas = [{ id: "ci0", display_order: 0 }];
    expect(columnaLineaPago(false, 0, lineas)).toEqual({});
    expect("contract_item_id" in columnaLineaPago(false, 0, lineas)).toBe(false);
    expect(columnaLineaPago(true, null, lineas)).toEqual({});
    expect(columnaLineaPago(true, 0, lineas)).toEqual({ contract_item_id: "ci0" });
    expect(columnaLineaPago(true, 5, lineas)).toEqual({});
  });
});

describe("unidades pendientes por línea (I4)", () => {
  const lin = (id: string, display_order: number, quantity: number) => ({ id, display_order, quantity });
  it("suma las cantidades de todas las partes vivas por display_order", () => {
    const lineas = [lin("a", 0, 3), lin("b", 1, 1)];
    expect(lineasConUnidadesPendientes(lineas, [{ display_order: 0, quantity: 2 }, { display_order: 0, quantity: 1 }, { display_order: 1, quantity: 1 }])).toEqual([]);
  });
  it("una parte borrada deja solo la diferencia", () => {
    const lineas = [lin("a", 0, 3), lin("b", 1, 1)];
    expect(lineasConUnidadesPendientes(lineas, [{ display_order: 0, quantity: 2 }, { display_order: 1, quantity: 1 }])).toEqual([
      lin("a", 0, 1),
    ]);
  });
  it("sin ninguna instalación, todo pendiente; un item sin cantidad cubre la línea", () => {
    const lineas = [lin("a", 0, 3)];
    expect(lineasConUnidadesPendientes(lineas, [])).toEqual([lin("a", 0, 3)]);
    expect(lineasConUnidadesPendientes(lineas, [{ display_order: 0, quantity: null }])).toEqual([]);
  });
});

describe("sinDireccionesAjenas (M1)", () => {
  it("la dirección que no es del cliente o de la empresa pasa a la principal", () => {
    const l = [
      { id: "a", display_order: 0, installation_address_id: "buena" },
      { id: "b", display_order: 1, installation_address_id: "ajena" },
      { id: "c", display_order: 2, installation_address_id: null },
    ];
    expect(sinDireccionesAjenas(l, new Set(["buena"])).map((x) => x.installation_address_id)).toEqual([
      "buena",
      null,
      null,
    ]);
  });
});
