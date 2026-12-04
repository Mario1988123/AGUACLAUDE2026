import { beforeEach, describe, expect, it, vi } from "vitest";

// Auditoría 2026-12-03: el IBAN nunca sale entero hacia el navegador, ni para
// el admin; el completo solo por `revelarIbanCuentaAction` (admin, una cuenta).

let sesion: { company_id: string | null; is_superadmin: boolean; roles: string[] } = {
  company_id: "co",
  is_superadmin: false,
  roles: ["company_admin"],
};
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/shared/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/shared/lib/auth/session", () => ({ requireSession: async () => sesion }));
const registrarAccionSensible = vi.fn(async (_e: unknown) => {});
vi.mock("@/modules/registro-sensible/registrar", () => ({
  registrarAccionSensible: (e: unknown) => registrarAccionSensible(e),
}));

type Fila = Record<string, unknown>;
const cuentas: Fila[] = [];
vi.mock("@/shared/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from() {
      const filtros: Array<(f: Fila) => boolean> = [];
      const datos = () => cuentas.filter((f) => filtros.every((p) => p(f)));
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
        maybeSingle: async () => ({ data: datos()[0] ?? null, error: null }),
        then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
          return Promise.resolve({ data: datos(), error: null }).then(ok, ko);
        },
      };
      return q;
    },
  }),
}));

import { listBankAccounts, revelarIbanCuentaAction } from "./actions";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const ID_OTRA = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  sesion = { company_id: "co", is_superadmin: false, roles: ["company_admin"] };
  cuentas.length = 0;
  cuentas.push(
    { id: ID1, customer_id: "cli", company_id: "co", iban: "ES9121000418450200051332", is_validated: true, is_primary: true, deleted_at: null },
    { id: ID2, customer_id: "cli", company_id: "co", iban: "ES00" + "0".repeat(20), is_validated: false, is_primary: false, deleted_at: null },
    { id: ID_OTRA, customer_id: "cli", company_id: "otra", iban: "ES7620770024003102575766", is_validated: true, is_primary: false, deleted_at: null },
  );
});

describe("listBankAccounts", () => {
  it("enmascara el IBAN también para el admin (4 primeros + 4 últimos)", async () => {
    const filas = await listBankAccounts("cli");
    expect(filas).toHaveLength(2);
    expect(filas[0]?.iban).toBe("ES91" + "*".repeat(16) + "1332");
    expect(filas[0]?.iban).not.toContain("0418");
  });

  it("deja el IBAN pendiente (ES00 + ceros) tal cual para reconocerlo", async () => {
    const filas = await listBankAccounts("cli");
    expect(filas[1]?.iban).toBe("ES00" + "0".repeat(20));
  });
});

describe("revelarIbanCuentaAction", () => {
  it("el admin recibe el IBAN completo de una cuenta de su empresa", async () => {
    await expect(revelarIbanCuentaAction(ID1)).resolves.toEqual({ ok: true, iban: "ES9121000418450200051332" });
  });

  it("deja rastro (G6) con solo los 4 últimos dígitos, nunca el IBAN", async () => {
    registrarAccionSensible.mockClear();
    await revelarIbanCuentaAction(ID1);
    expect(registrarAccionSensible).toHaveBeenCalledTimes(1);
    const e = registrarAccionSensible.mock.calls[0]![0] as { accion: string; detalle: Record<string, unknown> };
    expect(e.accion).toBe("iban_revelado");
    expect(e.detalle).toMatchObject({ cliente: "cli", cuenta: ID1, iban_final: "1332" });
    expect(JSON.stringify(e)).not.toContain("ES9121000418450200051332");
  });

  it("si no puede verlo, no deja rastro de revelado", async () => {
    registrarAccionSensible.mockClear();
    await revelarIbanCuentaAction(ID_OTRA);
    expect(registrarAccionSensible).not.toHaveBeenCalled();
  });

  it("no revela cuentas de otra empresa", async () => {
    const r = await revelarIbanCuentaAction(ID_OTRA);
    expect(r.ok).toBe(false);
  });

  it("un comercial no puede verlo", async () => {
    sesion = { company_id: "co", is_superadmin: false, roles: ["sales_rep", "commercial_director"] };
    const r = await revelarIbanCuentaAction(ID1);
    expect(r.ok).toBe(false);
  });
});
