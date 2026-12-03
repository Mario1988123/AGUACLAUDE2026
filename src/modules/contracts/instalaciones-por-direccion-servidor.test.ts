import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  crearInstalacionesPorDireccion,
  generarInstalacionesPendientesPorDireccion,
  otraInstalacionAbierta,
  otraInstalacionCompletada,
} from "./instalaciones-por-direccion-servidor";

type Fila = Record<string, unknown>;

/**
 * BD en memoria con lo justo del query builder de supabase-js que usan estas
 * funciones: select/eq/is/neq/in/order/limit/maybeSingle/single, insert con
 * select, count head y rpc.
 */
function bd(tablas: Record<string, Fila[]>) {
  let n = 0;
  const inserts: Array<{ tabla: string; filas: Fila[] }> = [];
  const updates: Array<{ tabla: string; cambios: Fila; filas: number }> = [];
  function from(tabla: string) {
    const filtros: Array<(f: Fila) => boolean> = [];
    let head = false;
    let insertadas: Fila[] | null = null;
    let cambios: Fila | null = null;
    const filtradas = () => (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
    const datos = () => {
      if (insertadas) return insertadas;
      if (cambios) {
        const filas = filtradas();
        for (const f of filas) Object.assign(f, cambios);
        updates.push({ tabla, cambios, filas: filas.length });
        insertadas = filas;
        return filas;
      }
      return filtradas();
    };
    const res = () => (head ? { data: null, count: datos().length, error: null } : { data: datos(), error: null });
    const q = {
      update(v: Fila) {
        cambios = v;
        return q;
      },
      or(expr: string) {
        const partes = expr.split(",").map((p) => {
          const [c, op, ...resto] = p.split(".");
          const v = resto.join(".").replace(/^"|"$/g, "");
          return (f: Fila) =>
            op === "is" ? (f[c!] ?? null) === null : op === "lt" ? f[c!] != null && String(f[c!]) < v : false;
        });
        filtros.push((f) => partes.some((p) => p(f)));
        return q;
      },
      select(_c?: string, o?: { head?: boolean }) {
        if (o?.head) head = true;
        return q;
      },
      eq(c: string, v: unknown) {
        filtros.push((f) => f[c] === v);
        return q;
      },
      neq(c: string, v: unknown) {
        filtros.push((f) => f[c] !== v);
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
      order() {
        return q;
      },
      limit() {
        return q;
      },
      insert(v: Fila | Fila[]) {
        const filas = (Array.isArray(v) ? v : [v]).map((f) => ({ id: `${tabla}-${++n}`, deleted_at: null, ...f }));
        (tablas[tabla] ??= []).push(...filas);
        inserts.push({ tabla, filas });
        insertadas = filas;
        return q;
      },
      maybeSingle: async () => ({ data: datos()[0] ?? null, error: null }),
      single: async () => ({ data: datos()[0] ?? null, error: null }),
      then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
        return Promise.resolve(res()).then(ok, ko);
      },
    };
    return q;
  }
  return {
    db: { from, rpc: async () => ({ data: `I-2026-${String(++n).padStart(4, "0")}`, error: null }) },
    inserts,
    updates,
    tablas,
  };
}

const AJUSTES_ON = [{ company_id: "co", extra: { vision_apps: "as", multi_direccion: true } }];

function escenario(opts: {
  reparto?: string | null;
  dirs?: Array<string | null>;
  ajustes?: Fila[];
  previas?: Fila[];
  marca?: string | null;
}) {
  const dirs = opts.dirs ?? ["seg", null];
  return bd({
    company_settings: opts.ajustes ?? AJUSTES_ON,
    contracts: [
      {
        id: "c1",
        company_id: "co",
        customer_id: "cli",
        reparto_instalacion: opts.reparto ?? null,
        instalaciones_reparto_at: opts.marca ?? null,
      },
    ],
    contract_items: dirs.map((d, i) => ({
      id: `ci${i}`,
      contract_id: "c1",
      company_id: "co",
      product_id: `p${i}`,
      quantity: 1,
      display_order: i,
      notes: null,
      installation_address_id: d,
      parent_item_id: null,
    })),
    addresses: [
      { id: "pri", customer_id: "cli", company_id: "co", is_primary: true, deleted_at: null },
      { id: "seg", customer_id: "cli", company_id: "co", is_primary: false, deleted_at: null },
      // Dirección de otra empresa: nunca se copia a una instalación (M1).
      { id: "ajena", customer_id: "otro", company_id: "otra", is_primary: true, deleted_at: null },
    ],
    installations: opts.previas ?? [],
    installation_items: [],
  });
}

const llamar = (db: unknown) =>
  crearInstalacionesPorDireccion(db, { contractId: "c1", companyId: "co", actorUserId: "u", customerId: null });

describe("crearInstalacionesPorDireccion: el caso de siempre no cambia", () => {
  it("sin reparto (nulo) no hace nada: el bloque de siempre crea su única instalación", async () => {
    const b = escenario({ reparto: null });
    expect(await llamar(b.db)).toBe(false);
    expect(b.inserts).toHaveLength(0);
  });

  it("con 'una' no hace nada", async () => {
    const b = escenario({ reparto: "una" });
    expect(await llamar(b.db)).toBe(false);
    expect(b.inserts).toHaveLength(0);
  });

  it("con 'por_direccion' y la otra dirección ajena al cliente: no reparte (va a la principal)", async () => {
    const b = escenario({ reparto: "por_direccion", dirs: ["ajena", null] });
    expect(await llamar(b.db)).toBe(false);
    expect(b.inserts).toHaveLength(0);
  });

  it("con 'por_direccion' pero una sola dirección no hace nada", async () => {
    const b = escenario({ reparto: "por_direccion", dirs: [null, null] });
    expect(await llamar(b.db)).toBe(false);
    expect(b.inserts).toHaveLength(0);
  });

  it("con el interruptor apagado no hace nada aunque el contrato diga 'por_direccion'", async () => {
    const b = escenario({ reparto: "por_direccion", ajustes: [{ company_id: "co", extra: { vision_apps: "as", multi_direccion: false } }] });
    expect(await llamar(b.db)).toBe(false);
    expect(b.inserts).toHaveLength(0);
  });

  it("si ya existe la instalación de siempre (sin dirección), no duplica", async () => {
    const b = escenario({
      reparto: "por_direccion",
      previas: [{ id: "vieja", contract_id: "c1", kind: "normal", status: "unscheduled", address_id: null, deleted_at: null }],
    });
    expect(await llamar(b.db)).toBe(false);
    expect(b.inserts).toHaveLength(0);
  });
});

describe("crearInstalacionesPorDireccion: una por dirección", () => {
  it("crea una instalación por dirección con su address_id y sus líneas", async () => {
    const b = escenario({ reparto: "por_direccion" });
    expect(await llamar(b.db)).toBe(true);
    const insts = b.tablas.installations!;
    expect(insts.map((i) => i.address_id)).toEqual(["pri", "seg"]);
    expect(insts.every((i) => i.kind === "normal" && i.status === "unscheduled" && i.contract_id === "c1")).toBe(true);
    const items = b.tablas.installation_items!;
    expect(items.filter((it) => it.installation_id === insts[0]!.id).map((it) => it.product_id)).toEqual(["p1"]);
    expect(items.filter((it) => it.installation_id === insts[1]!.id).map((it) => it.product_id)).toEqual(["p0"]);
  });

  it("un reintento no duplica instalaciones ni líneas", async () => {
    const b = escenario({ reparto: "por_direccion" });
    await llamar(b.db);
    const antes = b.inserts.length;
    expect(await llamar(b.db)).toBe(true);
    expect(b.inserts.length).toBe(antes);
    expect(b.tablas.installations).toHaveLength(2);
    expect(b.tablas.installation_items).toHaveLength(2);
  });
});

describe("guardas de la segunda instalación", () => {
  it("con una sola instalación no hay otra completada ni abierta (lo de siempre)", async () => {
    const b = bd({ installations: [{ id: "i1", contract_id: "c1", kind: "normal", status: "completed", deleted_at: null }] });
    expect(await otraInstalacionCompletada(b.db, "c1", "i1")).toBe(false);
    expect(await otraInstalacionAbierta(b.db, "c1", "i1")).toBe(false);
  });

  it("contrato normal (sin 'por_direccion') con dos instalaciones: lo de siempre", async () => {
    const b = bd({
      contracts: [{ id: "c1", reparto_instalacion: null }],
      installations: [
        { id: "i1", contract_id: "c1", kind: "normal", status: "completed", deleted_at: null },
        { id: "i2", contract_id: "c1", kind: "normal", status: "scheduled", deleted_at: null },
      ],
    });
    expect(await otraInstalacionCompletada(b.db, "c1", "i2")).toBe(false);
    expect(await otraInstalacionAbierta(b.db, "c1", "i1")).toBe(false);
  });

  it("con dos: la segunda ve la primera completada; la primera ve la segunda abierta", async () => {
    const b = bd({
      contracts: [{ id: "c1", reparto_instalacion: "por_direccion" }],
      installations: [
        { id: "i1", contract_id: "c1", kind: "normal", status: "completed", deleted_at: null },
        { id: "i2", contract_id: "c1", kind: "normal", status: "scheduled", deleted_at: null },
      ],
    });
    expect(await otraInstalacionCompletada(b.db, "c1", "i2")).toBe(true);
    expect(await otraInstalacionAbierta(b.db, "c1", "i1")).toBe(true);
  });
});

describe("contratos de siempre: ni cerrojo ni escrituras", () => {
  it("sin 'por_direccion' no toca el contrato (no reclama la marca)", async () => {
    for (const reparto of [null, "una"]) {
      const b = escenario({ reparto });
      expect(await llamar(b.db)).toBe(false);
      expect(b.updates).toHaveLength(0);
      expect(b.inserts).toHaveLength(0);
    }
  });

  it("«Generar instalación» en un contrato de siempre: manejado false (lo de siempre)", async () => {
    const b = escenario({ reparto: null });
    const r = await generarInstalacionesPendientesPorDireccion(b.db, {
      contractId: "c1",
      companyId: "co",
      actorUserId: "u",
      customerId: null,
      programacion: {},
    });
    expect(r.manejado).toBe(false);
    expect(b.inserts).toHaveLength(0);
    expect(b.updates).toHaveLength(0);
  });
});

describe("cerrojo e idempotencia sin el índice único", () => {
  it("reclama la marca y la suelta al terminar", async () => {
    const b = escenario({ reparto: "por_direccion" });
    expect(await llamar(b.db)).toBe(true);
    expect(b.updates.map((u) => u.cambios.instalaciones_reparto_at === null)).toEqual([false, true]);
    expect(b.tablas.contracts![0]!.instalaciones_reparto_at).toBeNull();
  });

  it("si otra llamada tiene la marca (reciente), no crea nada pero dice que se encarga", async () => {
    const b = escenario({ reparto: "por_direccion", marca: new Date().toISOString() });
    expect(await llamar(b.db)).toBe(true);
    expect(b.inserts).toHaveLength(0);
  });

  it("una marca vieja (proceso muerto) no bloquea", async () => {
    const b = escenario({ reparto: "por_direccion", marca: new Date(Date.now() - 10 * 60_000).toISOString() });
    expect(await llamar(b.db)).toBe(true);
    expect(b.tablas.installations).toHaveLength(2);
  });

  it("con una instalación dividida (dos en la misma dirección) un reintento no duplica", async () => {
    const b = escenario({ reparto: "por_direccion", dirs: ["seg", "seg", null] });
    await llamar(b.db);
    // Se divide a mano la de «seg»: su segunda línea pasa a otra instalación.
    const seg = b.tablas.installations!.find((i) => i.address_id === "seg")!;
    b.tablas.installations!.push({ ...seg, id: "dividida" });
    const linea = b.tablas.installation_items!.find((it) => it.installation_id === seg.id)!;
    linea.installation_id = "dividida";
    const antes = b.inserts.length;
    expect(await llamar(b.db)).toBe(true);
    expect(b.inserts.length).toBe(antes);
  });
});

describe("«Generar instalación» en un contrato por dirección", () => {
  it("crea solo las de las líneas sin instalación, con la programación elegida", async () => {
    const b = escenario({ reparto: "por_direccion" });
    await llamar(b.db);
    // La instalación de «seg» se canceló: su línea queda sin instalación.
    const seg = b.tablas.installations!.find((i) => i.address_id === "seg")!;
    seg.status = "cancelled";
    const r = await generarInstalacionesPendientesPorDireccion(b.db, {
      contractId: "c1",
      companyId: "co",
      actorUserId: "u",
      customerId: null,
      programacion: { scheduled_at: "2026-12-10T10:00:00", installer_user_id: "tec" },
    });
    expect(r.manejado).toBe(true);
    expect(r.creadas).toHaveLength(1);
    const nueva = b.tablas.installations!.find((i) => i.id === r.creadas[0])!;
    expect(nueva).toMatchObject({ address_id: "seg", status: "scheduled", installer_user_id: "tec" });
    expect(b.tablas.installation_items!.filter((it) => it.installation_id === nueva.id).map((it) => it.product_id)).toEqual([
      "p0",
    ]);
  });

  it("dividida por unidades y borrada una parte: genera solo las unidades que faltan (I4)", async () => {
    const b = escenario({ reparto: "por_direccion" });
    b.tablas.contract_items![0]!.quantity = 3; // 3 unidades a «seg»
    await llamar(b.db);
    const seg = b.tablas.installations!.find((i) => i.address_id === "seg")!;
    const linea = b.tablas.installation_items!.find((it) => it.installation_id === seg.id)!;
    expect(linea.quantity).toBe(3);
    // Se divide por unidades (2 aquí + 1 en «dividida») y luego se borra la parte.
    linea.quantity = 2;
    b.tablas.installations!.push({ ...seg, id: "dividida", deleted_at: new Date().toISOString(), status: "cancelled" });
    b.tablas.installation_items!.push({ ...linea, id: "parte", installation_id: "dividida", quantity: 1 });
    const r = await generarInstalacionesPendientesPorDireccion(b.db, {
      contractId: "c1",
      companyId: "co",
      actorUserId: "u",
      customerId: null,
      programacion: {},
    });
    expect(r.creadas).toHaveLength(1);
    const nuevas = b.tablas.installation_items!.filter((it) => it.installation_id === r.creadas[0]);
    expect(nuevas.map((it) => [it.product_id, it.quantity])).toEqual([["p0", 1]]);
  });

  it("dividida por unidades con las dos partes vivas: todo cubierto", async () => {
    const b = escenario({ reparto: "por_direccion" });
    b.tablas.contract_items![0]!.quantity = 3;
    await llamar(b.db);
    const seg = b.tablas.installations!.find((i) => i.address_id === "seg")!;
    const linea = b.tablas.installation_items!.find((it) => it.installation_id === seg.id)!;
    linea.quantity = 2;
    b.tablas.installations!.push({ ...seg, id: "dividida" });
    b.tablas.installation_items!.push({ ...linea, id: "parte", installation_id: "dividida", quantity: 1 });
    const r = await generarInstalacionesPendientesPorDireccion(b.db, {
      contractId: "c1",
      companyId: "co",
      actorUserId: "u",
      customerId: null,
      programacion: {},
    });
    expect(r).toMatchObject({ manejado: true, creadas: [] });
  });

  it("con todo cubierto no crea nada", async () => {
    const b = escenario({ reparto: "por_direccion" });
    await llamar(b.db);
    const r = await generarInstalacionesPendientesPorDireccion(b.db, {
      contractId: "c1",
      companyId: "co",
      actorUserId: "u",
      customerId: null,
      programacion: {},
    });
    expect(r).toMatchObject({ manejado: true, creadas: [] });
  });
});
