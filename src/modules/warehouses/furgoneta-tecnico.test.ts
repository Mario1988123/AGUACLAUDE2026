import { describe, expect, it } from "vitest";
import { furgonetaDeTecnico, furgonetaFilaDeTecnico } from "./furgoneta-tecnico";

type Fila = Record<string, unknown>;

/** Lo justo del query builder: eq/is/in filtran; order ordena por la columna. */
function bd(filas: Fila[]) {
  const filtros: Array<(f: Fila) => boolean> = [];
  const ordenes: string[] = [];
  const q = {
    select: () => q,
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
    order(c: string) {
      ordenes.push(c);
      return q;
    },
    then(ok: (r: unknown) => unknown) {
      const data = filas
        .filter((f) => filtros.every((p) => p(f)))
        .sort((a, b) => {
          for (const c of ordenes) {
            const r = String(a[c]).localeCompare(String(b[c]));
            if (r) return r;
          }
          return 0;
        });
      return Promise.resolve({ data, error: null }).then(ok);
    },
  };
  return { from: () => q };
}

const w = (o: Fila): Fila => ({
  company_id: "co",
  kind: "vehicle",
  is_active: true,
  deleted_at: null,
  name: "Furgo",
  created_at: "2026-01-01",
  ...o,
});

describe("furgoneta del técnico (regla única, M5)", () => {
  it("activa, sin borrar, de la empresa; con varias, la más antigua", async () => {
    const db = bd([
      w({ id: "inactiva", assigned_user_id: "t1", is_active: false, created_at: "2025-01-01" }),
      w({ id: "borrada", assigned_user_id: "t1", deleted_at: "2026-02-01", created_at: "2025-01-01" }),
      w({ id: "otra-empresa", assigned_user_id: "t1", company_id: "x", created_at: "2025-01-01" }),
      w({ id: "almacen", assigned_user_id: "t1", kind: "main", created_at: "2025-01-01" }),
      w({ id: "nueva", assigned_user_id: "t1", created_at: "2026-05-01" }),
      w({ id: "vieja", assigned_user_id: "t1", created_at: "2026-02-01" }),
    ]);
    expect(await furgonetaDeTecnico(db, "co", ["t1"])).toBe("vieja");
  });

  it("orden de usuarios: el primero que tenga; sin usuarios, null", async () => {
    const db = bd([w({ id: "f2", assigned_user_id: "t2" })]);
    expect((await furgonetaFilaDeTecnico(db, "co", ["t1", "t2"]))?.id).toBe("f2");
    expect(await furgonetaDeTecnico(db, "co", [null, undefined])).toBeNull();
  });
});
