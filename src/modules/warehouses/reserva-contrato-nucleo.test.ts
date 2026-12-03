import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { reservarStockContrato } from "./reserva-contrato-nucleo";

type Fila = Record<string, unknown>;

/** BD en memoria con lo justo del query builder que usa el núcleo. */
function bd(tablas: Record<string, Fila[]>) {
  function from(tabla: string) {
    const filtros: Array<(f: Fila) => boolean> = [];
    let insertadas: Fila[] | null = null;
    const datos = () => insertadas ?? (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
    const q = {
      select: () => q,
      order: () => q,
      limit: () => q,
      insert(v: Fila | Fila[]) {
        insertadas = Array.isArray(v) ? v : [v];
        (tablas[tabla] ??= []).push(...insertadas);
        return q;
      },
      eq(c: string, v: unknown) {
        filtros.push((f) => f[c] === v);
        return q;
      },
      is(c: string, v: unknown) {
        filtros.push((f) => (f[c] ?? null) === v);
        return q;
      },
      maybeSingle: async () => ({ data: datos()[0] ?? null, error: null }),
      then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
        return Promise.resolve({ data: datos(), error: null }).then(ok, ko);
      },
    };
    return q;
  }
  return { from, tablas };
}

const base = () =>
  bd({
    contracts: [{ id: "c1", company_id: "co" }],
    warehouses: [
      { id: "furgo", company_id: "co", kind: "vehicle", deleted_at: null },
      { id: "central", company_id: "co", kind: "main", deleted_at: null },
    ],
    contract_items: [
      { contract_id: "c1", company_id: "co", product_id: "p1", quantity: 1 },
      { contract_id: "c1", company_id: "co", product_id: "p2", quantity: 2 },
      { contract_id: "c1", company_id: "co", product_id: null, quantity: 1 },
    ],
    stock_reservations: [],
  });

describe("reservarStockContrato (firma presencial y a distancia)", () => {
  it("reserva sin sesión en el almacén principal, con actor nulo", async () => {
    const db = base();
    const r = await reservarStockContrato(db, { companyId: "co", contractId: "c1", actorUserId: null });
    expect(r).toMatchObject({ ok: true, reserved: 2, warehouseId: "central" });
    expect(db.tablas.stock_reservations).toHaveLength(2);
    expect(db.tablas.stock_reservations?.[0]).toMatchObject({
      company_id: "co",
      warehouse_id: "central",
      status: "active",
      reserved_by: null,
    });
  });

  it("es idempotente: un reintento no reserva dos veces", async () => {
    const db = base();
    await reservarStockContrato(db, { companyId: "co", contractId: "c1", actorUserId: "u1" });
    const r2 = await reservarStockContrato(db, { companyId: "co", contractId: "c1", actorUserId: "u1" });
    expect(r2).toEqual({ ok: true, reserved: 0 });
    expect(db.tablas.stock_reservations).toHaveLength(2);
  });

  it("no reserva contra un contrato de otra empresa", async () => {
    const db = base();
    const r = await reservarStockContrato(db, { companyId: "otra", contractId: "c1", actorUserId: "u1" });
    expect(r.ok).toBe(false);
    expect(db.tablas.stock_reservations).toHaveLength(0);
  });

  it("sin almacén devuelve error sin lanzar", async () => {
    const db = base();
    db.tablas.warehouses = [];
    const r = await reservarStockContrato(db, { companyId: "co", contractId: "c1", actorUserId: null });
    expect(r).toMatchObject({ ok: false, error: "No hay almacén configurado" });
  });
});
