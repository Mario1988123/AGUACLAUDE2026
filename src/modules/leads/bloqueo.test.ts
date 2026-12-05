import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lead bloqueado (Mario 2026-12-05): tras rechazar la oficina un alta a
 * distancia, el lead no se trabaja; admin y director lo desbloquean o lo
 * borran. BD de mentira que registra cada consulta.
 */

type Op = { metodo: string; args: unknown[] };
type Consulta = { tabla: string; ops: Op[] };
let consultas: Consulta[] = [];
let resolver: (c: Consulta) => unknown = () => ({ data: null, error: null });

function fakeDb() {
  return {
    from(tabla: string) {
      const c: Consulta = { tabla, ops: [] };
      consultas.push(c);
      const cadena: Record<string, unknown> = {};
      for (const m of ["select", "insert", "update", "eq", "is", "in", "not"]) {
        cadena[m] = (...args: unknown[]) => {
          c.ops.push({ metodo: m, args });
          return cadena;
        };
      }
      cadena.maybeSingle = () => Promise.resolve(resolver(c));
      cadena.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(resolver(c)).then(ok, ko);
      return cadena;
    },
  };
}

let sesion = { company_id: "co-1", user_id: "u-1", roles: ["company_admin"], is_superadmin: false };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/shared/lib/auth/session", () => ({ requireSession: async () => sesion }));

const LEAD = "11111111-1111-4111-8111-111111111111";

function updates(): Array<Record<string, unknown>> {
  return consultas
    .filter((c) => c.tabla === "leads")
    .flatMap((c) => c.ops.filter((o) => o.metodo === "update").map((o) => o.args[0] as Record<string, unknown>));
}

beforeEach(() => {
  consultas = [];
  sesion = { company_id: "co-1", user_id: "u-1", roles: ["company_admin"], is_superadmin: false };
  resolver = (c) => {
    const esUpdate = c.ops.some((o) => o.metodo === "update");
    if (c.tabla === "leads" && !esUpdate) return { data: { id: LEAD, bloqueado_at: "2026-12-05T10:00:00Z" }, error: null };
    return { data: esUpdate ? [{ id: LEAD }] : null, error: null };
  };
});

describe("no se trabaja un lead bloqueado", () => {
  it("exigirLeadNoBloqueado lanza con el lead bloqueado y filtra por empresa", async () => {
    const { exigirLeadNoBloqueado } = await import("./bloqueo-servidor");
    await expect(exigirLeadNoBloqueado(fakeDb(), "co-1", LEAD)).rejects.toThrow(/bloqueado/);
    const c = consultas[0]!;
    expect(c.ops).toContainEqual({ metodo: "eq", args: ["company_id", "co-1"] });
  });

  it("falla en blando: sin la columna (migración sin aplicar) no bloquea", async () => {
    resolver = () => ({ data: null, error: { message: 'column "bloqueado_at" does not exist' } });
    const { exigirLeadNoBloqueado, leadBloqueado } = await import("./bloqueo-servidor");
    await expect(exigirLeadNoBloqueado(fakeDb(), "co-1", LEAD)).resolves.toBeUndefined();
    expect(await leadBloqueado(fakeDb(), "co-1", LEAD)).toBe(false);
  });
});

describe("desbloquear y borrar", () => {
  it("admin desbloquea: vuelve a estar disponible", async () => {
    const { desbloquearLeadAction } = await import("./bloqueo-actions");
    expect(await desbloquearLeadAction({ lead_id: LEAD })).toEqual({ ok: true });
    expect(updates()).toContainEqual({ bloqueado_at: null, bloqueado_motivo: null, bloqueado_por: null });
  });

  it("director borra (borrado lógico)", async () => {
    sesion = { ...sesion, roles: ["commercial_director"] };
    const { borrarLeadBloqueadoAction } = await import("./bloqueo-actions");
    expect(await borrarLeadBloqueadoAction({ lead_id: LEAD })).toEqual({ ok: true });
    const u = updates();
    expect(u).toHaveLength(1);
    expect(u[0]!.deleted_at).toBeTruthy();
  });

  it("el comercial no puede ni desbloquear ni borrar", async () => {
    sesion = { ...sesion, roles: ["sales_rep"] };
    const { borrarLeadBloqueadoAction, desbloquearLeadAction } = await import("./bloqueo-actions");
    expect((await desbloquearLeadAction({ lead_id: LEAD })).ok).toBe(false);
    expect((await borrarLeadBloqueadoAction({ lead_id: LEAD })).ok).toBe(false);
    expect(consultas).toHaveLength(0);
  });

  it("un lead que no está bloqueado no se toca por aquí", async () => {
    resolver = (c) => {
      const esUpdate = c.ops.some((o) => o.metodo === "update");
      if (!esUpdate) return { data: { id: LEAD, bloqueado_at: null }, error: null };
      return { data: [{ id: LEAD }], error: null };
    };
    const { borrarLeadBloqueadoAction } = await import("./bloqueo-actions");
    expect((await borrarLeadBloqueadoAction({ lead_id: LEAD })).ok).toBe(false);
    expect(updates()).toHaveLength(0);
  });
});
