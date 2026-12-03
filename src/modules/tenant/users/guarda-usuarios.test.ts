import { describe, expect, it } from "vitest";
import {
  CLAVE_ALTA_EMPRESA,
  EMAIL_EN_USO,
  USUARIO_NO_ENCONTRADO,
  buscarUsuarioAuthPorEmail,
  decidirAltaConEmail,
  describirUsuarioExistente,
  esErrorEmailYaRegistrado,
  evaluarUsuarioDestino,
  exigirUsuarioGestionable,
  type UsuarioAuthExistente,
} from "./guarda-usuarios";

const EMPRESA_A = "11111111-1111-4111-8111-111111111111";
const EMPRESA_B = "22222222-2222-4222-8222-222222222222";
const USUARIO = "33333333-3333-4333-8333-333333333333";

const adminA = { user_id: "a", is_superadmin: false, company_id: EMPRESA_A };
const superadmin = { user_id: "s", is_superadmin: true, company_id: null };

describe("evaluarUsuarioDestino", () => {
  it("deja gestionar a un usuario de la misma empresa", () => {
    expect(
      evaluarUsuarioDestino(adminA, { perfilCompanyId: EMPRESA_A, esSuperadmin: false, esCuentaPortal: false }),
    ).toEqual({ ok: true, companyId: EMPRESA_A });
  });

  it("rechaza a un usuario de otra empresa", () => {
    expect(
      evaluarUsuarioDestino(adminA, { perfilCompanyId: EMPRESA_B, esSuperadmin: false, esCuentaPortal: false }),
    ).toEqual({ ok: false, error: USUARIO_NO_ENCONTRADO });
  });

  it("rechaza siempre a un superadmin, aunque tenga perfil en la empresa", () => {
    expect(
      evaluarUsuarioDestino(adminA, { perfilCompanyId: EMPRESA_A, esSuperadmin: true, esCuentaPortal: false }).ok,
    ).toBe(false);
    expect(
      evaluarUsuarioDestino(superadmin, { perfilCompanyId: EMPRESA_A, esSuperadmin: true, esCuentaPortal: false }).ok,
    ).toBe(false);
  });

  it("rechaza cuentas del portal y cuentas sin perfil", () => {
    expect(
      evaluarUsuarioDestino(adminA, { perfilCompanyId: EMPRESA_A, esSuperadmin: false, esCuentaPortal: true }).ok,
    ).toBe(false);
    expect(
      evaluarUsuarioDestino(adminA, { perfilCompanyId: null, esSuperadmin: false, esCuentaPortal: false }).ok,
    ).toBe(false);
  });

  it("el admin sin empresa no gestiona a nadie", () => {
    expect(
      evaluarUsuarioDestino(
        { ...adminA, company_id: null },
        { perfilCompanyId: EMPRESA_A, esSuperadmin: false, esCuentaPortal: false },
      ).ok,
    ).toBe(false);
  });

  it("el superadmin gestiona usuarios de cualquier empresa", () => {
    expect(
      evaluarUsuarioDestino(superadmin, { perfilCompanyId: EMPRESA_B, esSuperadmin: false, esCuentaPortal: false }),
    ).toEqual({ ok: true, companyId: EMPRESA_B });
  });
});

describe("decidirAltaConEmail", () => {
  const base: UsuarioAuthExistente = {
    id: USUARIO,
    esSuperadmin: false,
    esCuentaPortal: false,
    perfilCompanyId: null,
    haEntrado: false,
    altaCompanyId: null,
  };

  it("correo nuevo → crear", () => {
    expect(decidirAltaConEmail(adminA, null)).toEqual({ accion: "crear" });
  });

  it("correo de un superadmin → no se toca, error genérico", () => {
    const r = decidirAltaConEmail(adminA, { ...base, esSuperadmin: true, haEntrado: true });
    expect(r).toEqual({ accion: "rechazar", error: EMAIL_EN_USO });
    // Ni siquiera si invita el superadmin.
    expect(decidirAltaConEmail(superadmin, { ...base, esSuperadmin: true }).accion).toBe("rechazar");
  });

  it("correo de una cuenta del portal → error genérico", () => {
    expect(decidirAltaConEmail(adminA, { ...base, esCuentaPortal: true })).toEqual({
      accion: "rechazar",
      error: EMAIL_EN_USO,
    });
  });

  it("correo de otra empresa → error genérico, sin decir cuál", () => {
    expect(decidirAltaConEmail(adminA, { ...base, perfilCompanyId: EMPRESA_B })).toEqual({
      accion: "rechazar",
      error: EMAIL_EN_USO,
    });
  });

  it("correo ya de esta empresa → aviso propio", () => {
    const r = decidirAltaConEmail(adminA, { ...base, perfilCompanyId: EMPRESA_A });
    expect(r.accion).toBe("rechazar");
    expect(r.accion === "rechazar" && r.error).toMatch(/esta empresa/);
  });

  it("cuenta sin perfil de origen desconocido → no se recupera", () => {
    expect(decidirAltaConEmail(adminA, base)).toEqual({ accion: "rechazar", error: EMAIL_EN_USO });
  });

  it("alta a medias de esta misma empresa que nunca ha entrado → se recupera", () => {
    expect(decidirAltaConEmail(adminA, { ...base, altaCompanyId: EMPRESA_A })).toEqual({
      accion: "recuperar",
      userId: USUARIO,
    });
  });

  it("alta de esta empresa pero que ya ha entrado → no se recupera", () => {
    expect(decidirAltaConEmail(adminA, { ...base, altaCompanyId: EMPRESA_A, haEntrado: true }).accion).toBe(
      "rechazar",
    );
  });

  it("alta de otra empresa → no se recupera", () => {
    expect(decidirAltaConEmail(adminA, { ...base, altaCompanyId: EMPRESA_B }).accion).toBe("rechazar");
  });

  it("el superadmin puede recuperar una cuenta huérfana normal", () => {
    expect(decidirAltaConEmail(superadmin, { ...base, haEntrado: true })).toEqual({
      accion: "recuperar",
      userId: USUARIO,
    });
  });
});

describe("esErrorEmailYaRegistrado", () => {
  it("reconoce el código y el mensaje de Supabase", () => {
    expect(esErrorEmailYaRegistrado({ code: "email_exists" })).toBe(true);
    expect(
      esErrorEmailYaRegistrado({ message: "A user with this email address has already been registered" }),
    ).toBe(true);
    expect(esErrorEmailYaRegistrado({ message: "Password should be at least 6 characters" })).toBe(false);
    expect(esErrorEmailYaRegistrado(null)).toBe(false);
  });
});

/** Cliente de servicio falso: tablas como listas de filas. */
function clienteFalso(tablas: Record<string, Array<Record<string, unknown>>>, usuariosAuth: unknown[] = []) {
  const paginasPedidas: number[] = [];
  return {
    paginasPedidas,
    from(tabla: string) {
      const filtros: Array<[string, unknown]> = [];
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => {
          filtros.push([col, v]);
          return q;
        },
        maybeSingle: async () => {
          const fila = (tablas[tabla] ?? []).find((f) => filtros.every(([c, v]) => f[c] === v));
          return { data: fila ?? null, error: null };
        },
      };
      return q;
    },
    auth: {
      admin: {
        listUsers: async ({ page, perPage }: { page: number; perPage: number }) => {
          paginasPedidas.push(page);
          const desde = (page - 1) * perPage;
          return { data: { users: usuariosAuth.slice(desde, desde + perPage) }, error: null };
        },
      },
    },
  };
}

describe("exigirUsuarioGestionable", () => {
  it("devuelve la empresa del destino si es de la empresa de la sesión", async () => {
    const db = clienteFalso({ user_profiles: [{ user_id: USUARIO, company_id: EMPRESA_A }] });
    await expect(exigirUsuarioGestionable(db, adminA, USUARIO)).resolves.toEqual({ companyId: EMPRESA_A });
  });

  it("rechaza al superadmin aunque alguien le haya creado un perfil en la empresa", async () => {
    const db = clienteFalso({
      user_profiles: [{ user_id: USUARIO, company_id: EMPRESA_A }],
      superadmins: [{ user_id: USUARIO }],
    });
    await expect(exigirUsuarioGestionable(db, adminA, USUARIO)).rejects.toThrow(USUARIO_NO_ENCONTRADO);
  });

  it("rechaza ids que no son uuid y usuarios de otra empresa", async () => {
    const db = clienteFalso({ user_profiles: [{ user_id: USUARIO, company_id: EMPRESA_B }] });
    await expect(exigirUsuarioGestionable(db, adminA, "no-es-un-id")).rejects.toThrow(USUARIO_NO_ENCONTRADO);
    await expect(exigirUsuarioGestionable(db, adminA, USUARIO)).rejects.toThrow(USUARIO_NO_ENCONTRADO);
  });
});

describe("buscarUsuarioAuthPorEmail", () => {
  it("recorre varias páginas y compara sin mayúsculas", async () => {
    const usuarios = Array.from({ length: 1500 }, (_, i) => ({ id: `u${i}`, email: `persona${i}@ejemplo.es` }));
    const db = clienteFalso({}, usuarios);
    const r = await buscarUsuarioAuthPorEmail(db, "PERSONA1200@ejemplo.es");
    expect(r?.id).toBe("u1200");
    expect(db.paginasPedidas).toEqual([1, 2]);
  });

  it("devuelve null si no está", async () => {
    const db = clienteFalso({}, [{ id: "u1", email: "otra@ejemplo.es" }]);
    await expect(buscarUsuarioAuthPorEmail(db, "nadie@ejemplo.es")).resolves.toBeNull();
  });
});

describe("describirUsuarioExistente", () => {
  it("lee la empresa de alta de app_metadata y si ya ha entrado", async () => {
    const db = clienteFalso({});
    const r = await describirUsuarioExistente(db, {
      id: USUARIO,
      last_sign_in_at: null,
      app_metadata: { [CLAVE_ALTA_EMPRESA]: EMPRESA_A },
    });
    expect(r).toEqual({
      id: USUARIO,
      esSuperadmin: false,
      esCuentaPortal: false,
      perfilCompanyId: null,
      haEntrado: false,
      altaCompanyId: EMPRESA_A,
    });
  });
});
