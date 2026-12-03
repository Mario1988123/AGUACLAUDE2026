import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/asistente/ajustes-servidor", () => ({ multiDireccionDeEmpresa: vi.fn() }));
vi.mock("@/modules/contracts/instalaciones-por-direccion-servidor", () => ({ leerRepartoDeContrato: vi.fn() }));

import { esColumnaInexistente, esInstalacionDividida } from "./dividir-servidor";

// Auditoría 2026-12-03, M8: la parte creada con «Dividir» no da
// points_per_installation propios (los da la instalación original).

type Fila = Record<string, unknown>;

/** BD en memoria; `sinColumna` simula la migración sin aplicar. */
function bd(tablas: Record<string, Fila[]>, sinColumna = false) {
  return {
    from(tabla: string) {
      const filtros: Array<(f: Fila) => boolean> = [];
      let columnas = "";
      const resultado = () => {
        if (sinColumna && tabla === "installations" && columnas.includes("dividida_de")) {
          return { data: null, error: { code: "42703", message: "column installations.dividida_de does not exist" } };
        }
        return { data: (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f))), error: null };
      };
      const q = {
        select(c: string) {
          columnas = c;
          return q;
        },
        limit: () => q,
        eq(c: string, v: unknown) {
          if (c === "payload->>nueva_instalacion_id") {
            filtros.push((f) => (f.payload as Fila | undefined)?.nueva_instalacion_id === v);
          } else filtros.push((f) => f[c] === v);
          return q;
        },
        maybeSingle: async () => {
          const r = resultado();
          return { data: (r.data as Fila[] | null)?.[0] ?? null, error: r.error };
        },
        then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
          return Promise.resolve(resultado()).then(ok, ko);
        },
      };
      return q;
    },
  };
}

describe("esInstalacionDividida", () => {
  it("la original no es dividida (da puntos)", async () => {
    const db = bd({ installations: [{ id: "i1", company_id: "co", dividida_de: null }], events: [] });
    await expect(esInstalacionDividida(db, "co", "i1")).resolves.toBe(false);
  });

  it("la parte nueva con dividida_de es dividida (no da puntos)", async () => {
    const db = bd({ installations: [{ id: "i2", company_id: "co", dividida_de: "i1" }], events: [] });
    await expect(esInstalacionDividida(db, "co", "i2")).resolves.toBe(true);
  });

  it("sin la columna, la reconoce por el evento installation.split", async () => {
    const tablas = {
      installations: [{ id: "i2", company_id: "co" }],
      events: [{ id: "e1", company_id: "co", kind: "installation.split", payload: { nueva_instalacion_id: "i2" } }],
    };
    await expect(esInstalacionDividida(bd(tablas, true), "co", "i2")).resolves.toBe(true);
    await expect(esInstalacionDividida(bd(tablas, true), "co", "i1")).resolves.toBe(false);
  });

  it("divididas antes de la migración (columna vacía) también por el evento", async () => {
    const db = bd({
      installations: [{ id: "i2", company_id: "co", dividida_de: null }],
      events: [{ id: "e1", company_id: "co", kind: "installation.split", payload: { nueva_instalacion_id: "i2" } }],
    });
    await expect(esInstalacionDividida(db, "co", "i2")).resolves.toBe(true);
  });

  it("no mira eventos de otra empresa", async () => {
    const db = bd({
      installations: [{ id: "i2", company_id: "co", dividida_de: null }],
      events: [{ id: "e1", company_id: "otra", kind: "installation.split", payload: { nueva_instalacion_id: "i2" } }],
    });
    await expect(esInstalacionDividida(db, "co", "i2")).resolves.toBe(false);
  });
});

describe("esColumnaInexistente", () => {
  it("reconoce el error de Postgres y el de la caché de PostgREST", () => {
    expect(esColumnaInexistente({ code: "42703", message: "column installations.dividida_de does not exist" }, "dividida_de")).toBe(true);
    expect(
      esColumnaInexistente({ code: "PGRST204", message: "Could not find the 'dividida_de' column of 'installations'" }, "dividida_de"),
    ).toBe(true);
    expect(esColumnaInexistente({ code: "23505", message: "duplicate key" }, "dividida_de")).toBe(false);
    expect(esColumnaInexistente(null, "dividida_de")).toBe(false);
  });
});
