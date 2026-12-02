import { describe, expect, it, vi } from "vitest";
import {
  columnaDireccion,
  conservarDirecciones,
  copiarDireccionesAlContrato,
  direccionesParaContrato,
  hayDireccionEnLineas,
  heredarDireccionDelPrincipal,
  idsDireccionesLineas,
  validarDireccionesLineas,
} from "./direccion-lineas";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

describe("líneas sin dirección (lo clásico): nada cambia", () => {
  const clasicas = [{ parent_index: null }, { parent_index: 0 }];

  it("no hay dirección, el array es el mismo y la columna no se envía", () => {
    expect(hayDireccionEnLineas(clasicas)).toBe(false);
    expect(heredarDireccionDelPrincipal(clasicas)).toBe(clasicas);
    expect(columnaDireccion(clasicas[0]!)).toEqual({});
    expect(columnaDireccion({ installation_address_id: null })).toEqual({});
    expect(columnaDireccion({ installation_address_id: "" })).toEqual({});
    expect(idsDireccionesLineas(clasicas)).toEqual([]);
  });

  it("validar sin direcciones no consulta la BD", async () => {
    const db = { from: vi.fn() };
    await validarDireccionesLineas(db, "co", null, clasicas);
    expect(db.from).not.toHaveBeenCalled();
  });
});

describe("líneas con dirección", () => {
  it("la columna solo va cuando hay valor", () => {
    expect(columnaDireccion({ installation_address_id: A })).toEqual({ installation_address_id: A });
  });

  it("extras y complementos heredan la de su principal", () => {
    const r = heredarDireccionDelPrincipal([
      { parent_index: null, installation_address_id: A },
      { parent_index: 0, installation_address_id: B },
      { parent_index: null },
      { parent_index: 2, installation_address_id: A },
    ]);
    expect(r.map((x) => x.installation_address_id ?? null)).toEqual([A, A, null, null]);
  });

  it("ids distintos sin nulos", () => {
    expect(
      idsDireccionesLineas([
        { installation_address_id: A },
        { installation_address_id: A },
        {},
        { installation_address_id: B },
      ]),
    ).toEqual([A, B]);
  });

  function dbDirecciones(filas: Array<{ id: string }>, error: { message: string } | null = null) {
    const q: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const m of ["select", "in", "eq"]) q[m] = vi.fn(() => q);
    q.is = vi.fn(async () => ({ data: filas, error }));
    return { from: vi.fn(() => q), q };
  }

  it("acepta direcciones del cliente y filtra por empresa y cliente", async () => {
    const db = dbDirecciones([{ id: A }]);
    await expect(validarDireccionesLineas(db, "co", "cli", [{ installation_address_id: A }])).resolves.toBeUndefined();
    expect(db.from).toHaveBeenCalledWith("addresses");
    expect(db.q.eq).toHaveBeenCalledWith("company_id", "co");
    expect(db.q.eq).toHaveBeenCalledWith("customer_id", "cli");
  });

  it("rechaza direcciones de otro cliente, sin cliente o con error", async () => {
    await expect(
      validarDireccionesLineas(dbDirecciones([]), "co", "cli", [{ installation_address_id: A }]),
    ).rejects.toThrow(/no es de este cliente/);
    await expect(
      validarDireccionesLineas(dbDirecciones([{ id: A }]), "co", null, [{ installation_address_id: A }]),
    ).rejects.toThrow(/cliente/);
    await expect(
      validarDireccionesLineas(dbDirecciones([], { message: "x" }), "co", "cli", [{ installation_address_id: A }]),
    ).rejects.toThrow(/comprobar/);
  });
});

describe("propuesta → contrato", () => {
  it("empareja por posición y solo devuelve las que tienen dirección", () => {
    const origen = [
      { display_order: 0, installation_address_id: null },
      { display_order: 1, installation_address_id: B },
      { display_order: 3, installation_address_id: A },
    ];
    // Propuesta con huecos en display_order (0, 1, 3) → contrato 0, 1, 2.
    const r = direccionesParaContrato(origen, [0, 1, 3], [
      { id: "c0", display_order: 0 },
      { id: "c1", display_order: 1 },
      { id: "c2", display_order: 2 },
    ]);
    expect(r).toEqual([
      { id: "c1", installation_address_id: B },
      { id: "c2", installation_address_id: A },
    ]);
  });

  it("sin direcciones no hay nada que escribir", () => {
    expect(
      direccionesParaContrato([{ display_order: 0, installation_address_id: null }], [0], [{ id: "c0", display_order: 0 }]),
    ).toEqual([]);
  });

  function dbCopia(lectura: { data: unknown; error: unknown }) {
    const updates: Array<{ tabla: string; valor: unknown }> = [];
    const db = {
      from: vi.fn((tabla: string) => {
        const q: Record<string, unknown> = {};
        q.select = vi.fn(() => q);
        q.eq = vi.fn(() => q);
        q.not = vi.fn(async () => lectura);
        q.update = vi.fn((valor: unknown) => {
          updates.push({ tabla, valor });
          const u: Record<string, unknown> = {};
          let n = 0;
          // La segunda .eq() cierra la cadena y se espera.
          u.eq = vi.fn(() => (++n >= 2 ? Promise.resolve({ error: null }) : u));
          return u;
        });
        return q;
      }),
    };
    return { db, updates };
  }

  it("columna ausente (migración sin aplicar) o sin direcciones: no escribe nada", async () => {
    const a = dbCopia({ data: null, error: { message: "column proposal_items.installation_address_id does not exist" } });
    await copiarDireccionesAlContrato(a.db, "co", "p", [0], [{ id: "c0", display_order: 0 }]);
    expect(a.updates).toEqual([]);
    const b = dbCopia({ data: [], error: null });
    await copiarDireccionesAlContrato(b.db, "co", "p", [0], [{ id: "c0", display_order: 0 }]);
    expect(b.updates).toEqual([]);
  });

  it("con dirección, la escribe en contract_items", async () => {
    const c = dbCopia({ data: [{ display_order: 1, installation_address_id: B }], error: null });
    await copiarDireccionesAlContrato(c.db, "co", "p", [0, 1], [
      { id: "c0", display_order: 0 },
      { id: "c1", display_order: 1 },
    ]);
    expect(c.updates).toEqual([{ tabla: "contract_items", valor: { installation_address_id: B } }]);
  });
});

type LineaT = { product_id: string; parent_index: number | null; quantity?: number; installation_address_id?: string | null };

describe("conservarDirecciones (edición en el formulario clásico, B.3.7)", () => {
  const antes = [
    { product_id: "p1", display_order: 0, installation_address_id: null },
    { product_id: "p2", display_order: 1, installation_address_id: A },
    { product_id: "p2", display_order: 2, installation_address_id: B },
  ];

  it("sin direcciones antes devuelve el MISMO array (lo clásico no cambia)", () => {
    const despues = [{ product_id: "p1", parent_index: null }];
    expect(
      conservarDirecciones([{ product_id: "p1", display_order: 0, installation_address_id: null }], despues),
    ).toBe(despues);
    expect(conservarDirecciones([], despues)).toBe(despues);
  });

  it("se conserva al cambiar precio o cantidad (mismo producto y orden)", () => {
    const r = conservarDirecciones<LineaT>(antes, [
      { product_id: "p1", parent_index: null, quantity: 3 },
      { product_id: "p2", parent_index: null, quantity: 2 },
      { product_id: "p2", parent_index: null, quantity: 1 },
    ]);
    expect(r.map((x) => x.installation_address_id ?? null)).toEqual([null, A, B]);
  });

  it("se pierde al quitar la línea y no se inventa en líneas nuevas", () => {
    const r = conservarDirecciones<LineaT>(antes, [
      { product_id: "p2", parent_index: null },
      { product_id: "p3", parent_index: null },
    ]);
    expect(r.map((x) => x.installation_address_id ?? null)).toEqual([A, null]);
  });

  it("los hijos del pack heredan la del principal", () => {
    const r = conservarDirecciones<LineaT>(
      [
        { product_id: "p2", display_order: 0, installation_address_id: A },
        { product_id: "x", display_order: 1, installation_address_id: A },
      ],
      [
        { product_id: "p2", parent_index: null },
        { product_id: "x", parent_index: 0 },
        { product_id: "x", parent_index: 0 },
      ],
    );
    expect(r.map((x) => x.installation_address_id ?? null)).toEqual([A, A, A]);
  });
});
