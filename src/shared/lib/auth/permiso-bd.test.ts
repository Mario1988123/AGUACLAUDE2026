import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { tienePermisoBd } from "./permiso-bd";

type Fila = Record<string, unknown>;

/** Cliente falso: filtra en memoria con eq / in / is y ordena por created_at. */
function dbFalsa(tablas: Record<string, Fila[]>) {
  return {
    from(tabla: string) {
      let filas = [...(tablas[tabla] ?? [])];
      let soloCuenta = false;
      const q = {
        select(_c: string, opts?: { head?: boolean }) {
          soloCuenta = Boolean(opts?.head);
          return q;
        },
        eq(col: string, v: unknown) {
          filas = filas.filter((f) => f[col] === v);
          return q;
        },
        in(col: string, vs: unknown[]) {
          filas = filas.filter((f) => vs.includes(f[col]));
          return q;
        },
        is(col: string, v: unknown) {
          filas = filas.filter((f) => (f[col] ?? null) === v);
          return q;
        },
        order(col: string, o: { ascending: boolean }) {
          filas.sort((a, b) =>
            String(a[col]) < String(b[col]) ? (o.ascending ? -1 : 1) : o.ascending ? 1 : -1,
          );
          return q;
        },
        then(res: (r: unknown) => unknown) {
          return Promise.resolve(
            soloCuenta ? { count: filas.length, error: null } : { data: filas, error: null },
          ).then(res);
        },
      };
      return q;
    },
  };
}

const CATALOGO = [
  { id: "p-own", module: "contracts", action: "create" },
  { id: "p-all", module: "contracts", action: "create" },
  { id: "p-view", module: "contracts", action: "view" },
];
const ROLES_PERMISOS = [
  { role_key: "sales_rep", permission_id: "p-own" },
  { role_key: "company_admin", permission_id: "p-all" },
  { role_key: "installer", permission_id: "p-view" },
];
const sesion = { user_id: "u1", company_id: "e1", is_superadmin: false };

describe("tienePermisoBd (réplica de app.can)", () => {
  it("superadmin siempre puede", async () => {
    const db = dbFalsa({});
    expect(await tienePermisoBd(db, { ...sesion, is_superadmin: true }, "contracts", "create")).toBe(true);
  });

  it("sin empresa no puede", async () => {
    const db = dbFalsa({ permissions_catalog: CATALOGO });
    expect(await tienePermisoBd(db, { ...sesion, company_id: null }, "contracts", "create")).toBe(false);
  });

  it("un rol activo con el permiso en cualquier alcance basta", async () => {
    const db = dbFalsa({
      permissions_catalog: CATALOGO,
      role_permissions: ROLES_PERMISOS,
      user_roles: [{ user_id: "u1", company_id: "e1", role_key: "sales_rep", revoked_at: null }],
    });
    expect(await tienePermisoBd(db, sesion, "contracts", "create")).toBe(true);
  });

  it("un rol revocado o de otra empresa no cuenta", async () => {
    const db = dbFalsa({
      permissions_catalog: CATALOGO,
      role_permissions: ROLES_PERMISOS,
      user_roles: [
        { user_id: "u1", company_id: "e1", role_key: "sales_rep", revoked_at: "2026-01-01" },
        { user_id: "u1", company_id: "e2", role_key: "company_admin", revoked_at: null },
        { user_id: "u1", company_id: "e1", role_key: "installer", revoked_at: null },
      ],
    });
    expect(await tienePermisoBd(db, sesion, "contracts", "create")).toBe(false);
  });

  it("la excepción vigente más reciente manda sobre los roles", async () => {
    const base = {
      permissions_catalog: CATALOGO,
      role_permissions: ROLES_PERMISOS,
      user_roles: [{ user_id: "u1", company_id: "e1", role_key: "sales_rep", revoked_at: null }],
    };
    const quitado = dbFalsa({
      ...base,
      permission_overrides: [
        { user_id: "u1", company_id: "e1", permission_id: "p-own", granted: true, expires_at: null, created_at: "2026-01-01" },
        { user_id: "u1", company_id: "e1", permission_id: "p-own", granted: false, expires_at: null, created_at: "2026-02-01" },
      ],
    });
    expect(await tienePermisoBd(quitado, sesion, "contracts", "create")).toBe(false);

    const caducado = dbFalsa({
      ...base,
      permission_overrides: [
        { user_id: "u1", company_id: "e1", permission_id: "p-own", granted: false, expires_at: "2000-01-01T00:00:00Z", created_at: "2026-02-01" },
      ],
    });
    expect(await tienePermisoBd(caducado, sesion, "contracts", "create")).toBe(true);

    const concedido = dbFalsa({
      permissions_catalog: CATALOGO,
      role_permissions: ROLES_PERMISOS,
      user_roles: [{ user_id: "u1", company_id: "e1", role_key: "installer", revoked_at: null }],
      permission_overrides: [
        { user_id: "u1", company_id: "e1", permission_id: "p-all", granted: true, expires_at: null, created_at: "2026-02-01" },
      ],
    });
    expect(await tienePermisoBd(concedido, sesion, "contracts", "create")).toBe(true);
  });
});
