import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { planCumplimientoReservas } from "./reservas-por-instalacion";
import { cumplirReservasDeInstalacion } from "./reservas-por-instalacion-servidor";

type Fila = Record<string, unknown>;

/** BD en memoria con lo justo: select/eq/in/order/maybeSingle, update e insert. */
function bd(tablas: Record<string, Fila[]>) {
  let n = 0;
  const escrituras: string[] = [];
  function from(tabla: string) {
    const filtros: Array<(f: Fila) => boolean> = [];
    let cambios: Fila | null = null;
    let insertadas: Fila[] | null = null;
    const datos = () => {
      if (insertadas) return insertadas;
      const filas = (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
      if (cambios) {
        for (const f of filas) Object.assign(f, cambios);
        escrituras.push(`update ${tabla}`);
        insertadas = filas;
      }
      return filas;
    };
    const q = {
      select: () => q,
      order: () => q,
      eq(c: string, v: unknown) {
        filtros.push((f) => f[c] === v);
        return q;
      },
      is(c: string, v: unknown) {
        filtros.push((f) => (f[c] ?? null) === v);
        return q;
      },
      in(c: string, v: unknown[]) {
        filtros.push((f) => v.includes(f[c]));
        return q;
      },
      update(v: Fila) {
        cambios = v;
        return q;
      },
      insert(v: Fila | Fila[]) {
        const filas = (Array.isArray(v) ? v : [v]).map((f) => ({ id: `${tabla}-${++n}`, ...f }));
        (tablas[tabla] ??= []).push(...filas);
        escrituras.push(`insert ${tabla}`);
        insertadas = filas;
        return q;
      },
      maybeSingle: async () => ({ data: datos()[0] ?? null, error: null }),
      then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
        return Promise.resolve({ data: datos(), error: null }).then(ok, ko);
      },
    };
    return q;
  }
  return { db: { from }, tablas, escrituras };
}

describe("planCumplimientoReservas", () => {
  it("cumple las reservas de lo instalado, por producto", () => {
    const plan = planCumplimientoReservas(
      [
        { id: "r1", product_id: "A", quantity: 1 },
        { id: "r2", product_id: "B", quantity: 1 },
      ],
      [{ product_id: "A", quantity: 1 }],
    );
    expect(plan).toEqual({ cumplir: ["r1"], partir: [] });
  });

  it("parte una reserva que cubre más de lo instalado", () => {
    const plan = planCumplimientoReservas([{ id: "r1", product_id: "A", quantity: 3 }], [{ product_id: "A", quantity: 1 }]);
    expect(plan).toEqual({ cumplir: [], partir: [{ id: "r1", quedan: 2, cumplidas: 1 }] });
  });

  it("consume de la más antigua a la más nueva y suma lo instalado del mismo producto", () => {
    const plan = planCumplimientoReservas(
      [
        { id: "r1", product_id: "A", quantity: 1 },
        { id: "r2", product_id: "A", quantity: 2 },
      ],
      [
        { product_id: "A", quantity: 1 },
        { product_id: "A", quantity: 1 },
      ],
    );
    expect(plan).toEqual({ cumplir: ["r1"], partir: [{ id: "r2", quedan: 1, cumplidas: 1 }] });
  });

  it("lo instalado sin reserva no hace nada", () => {
    expect(planCumplimientoReservas([{ id: "r1", product_id: "A", quantity: 1 }], [{ product_id: "Z", quantity: 4 }])).toEqual({
      cumplir: [],
      partir: [],
    });
  });

  it("una sola instalación con todo el contrato cumple todas sus reservas (mismo resultado que hoy)", () => {
    const reservas = [
      { id: "r1", product_id: "A", quantity: 2 },
      { id: "r2", product_id: "B", quantity: 1 },
    ];
    const plan = planCumplimientoReservas(reservas, [
      { product_id: "A", quantity: 2 },
      { product_id: "B", quantity: 1 },
    ]);
    expect(plan).toEqual({ cumplir: ["r1", "r2"], partir: [] });
  });
});

const RESERVAS = (): Fila[] => [
  { id: "r1", company_id: "co", contract_id: "c1", product_id: "A", quantity: 1, status: "active", warehouse_id: "w", reserved_at: "1", reserved_by: null },
  { id: "r2", company_id: "co", contract_id: "c1", product_id: "B", quantity: 2, status: "active", warehouse_id: "w", reserved_at: "2", reserved_by: null },
];

describe("cumplirReservasDeInstalacion", () => {
  it("contrato de siempre: devuelve false y no toca nada (se cumplen todas, como hoy)", async () => {
    for (const reparto of [null, "una"]) {
      const b = bd({ contracts: [{ id: "c1", reparto_instalacion: reparto }], stock_reservations: RESERVAS() });
      const r = await cumplirReservasDeInstalacion(b.db, {
        companyId: "co",
        contractId: "c1",
        installationId: "i1",
        instalado: [{ product_id: "A", quantity: 1 }],
      });
      expect(r).toBe(false);
      expect(b.escrituras).toEqual([]);
    }
  });

  it("por dirección con otra instalación abierta: solo las de esta instalación, y parte la que sobra", async () => {
    const b = bd({
      contracts: [{ id: "c1", reparto_instalacion: "por_direccion" }],
      stock_reservations: RESERVAS(),
      installations: [
        { id: "i1", contract_id: "c1", kind: "normal", status: "completed", deleted_at: null },
        { id: "i2", contract_id: "c1", kind: "normal", status: "scheduled", deleted_at: null },
      ],
    });
    const r = await cumplirReservasDeInstalacion(b.db, {
      companyId: "co",
      contractId: "c1",
      installationId: "i1",
      instalado: [
        { product_id: "A", quantity: 1 },
        { product_id: "B", quantity: 1 },
      ],
    });
    expect(r).toBe(true);
    const res = b.tablas.stock_reservations!;
    expect(res.find((x) => x.id === "r1")!.status).toBe("fulfilled");
    expect(res.find((x) => x.id === "r2")).toMatchObject({ status: "active", quantity: 1 });
    expect(res.filter((x) => x.product_id === "B" && x.status === "fulfilled").map((x) => x.quantity)).toEqual([1]);
  });

  it("por dirección y es la última por cerrar: cumple también lo que quede suelto", async () => {
    const b = bd({
      contracts: [{ id: "c1", reparto_instalacion: "por_direccion" }],
      stock_reservations: RESERVAS(),
      installations: [
        { id: "i1", contract_id: "c1", kind: "normal", status: "completed", deleted_at: null },
        { id: "i2", contract_id: "c1", kind: "normal", status: "completed", deleted_at: null },
      ],
    });
    await cumplirReservasDeInstalacion(b.db, {
      companyId: "co",
      contractId: "c1",
      installationId: "i2",
      instalado: [{ product_id: "A", quantity: 1 }],
    });
    expect(b.tablas.stock_reservations!.every((x) => x.status === "fulfilled")).toBe(true);
  });
});
