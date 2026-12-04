import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Fija el comportamiento de createCustomerAction (alta clásica de cliente)
 * para que partirla en «núcleo + envoltorio» no cambie nada: mismos datos
 * guardados, mismos efectos (dedupe, dueño desde el lead, lead convertido,
 * direcciones movidas, evento, aviso, revalidate) y MISMA redirección.
 *
 * Se escribió y pasó contra la acción ANTES del refactor; después tiene que
 * seguir pasando sin tocar ni una expectativa.
 */

// ── Registro de llamadas a la BD de mentira ──────────────────────────────
type Op = { metodo: string; args: unknown[] };
type Consulta = { cliente: "server" | "admin"; tabla: string; ops: Op[] };
const consultas: Consulta[] = [];
const orden: string[] = [];

type Resolver = (c: Consulta) => unknown;
let resolverServer: Resolver = () => ({ data: null, error: null });
let resolverAdmin: Resolver = () => ({ data: null, error: null });

function fakeDb(cliente: "server" | "admin") {
  return {
    from(tabla: string) {
      const c: Consulta = { cliente, tabla, ops: [] };
      consultas.push(c);
      const resolver = () => (cliente === "server" ? resolverServer(c) : resolverAdmin(c));
      const cadena: Record<string, unknown> = {};
      for (const m of ["select", "insert", "update", "eq", "is", "in", "neq", "order", "limit"]) {
        cadena[m] = (...args: unknown[]) => {
          c.ops.push({ metodo: m, args });
          if (m === "insert" || m === "update") orden.push(`${cliente}:${tabla}.${m}`);
          return cadena;
        };
      }
      cadena.single = () => Promise.resolve(resolver());
      cadena.maybeSingle = () => Promise.resolve(resolver());
      cadena.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(resolver()).then(ok, ko);
      return cadena;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/supabase/server", () => ({ createClient: async () => fakeDb("server") }));
vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb("admin") }));
vi.mock("@/shared/lib/auth/session", () => ({
  requireSession: vi.fn(async () => ({
    company_id: "co-1",
    user_id: "u-1",
    roles: ["sales_rep"],
    is_superadmin: false,
  })),
}));
vi.mock("@/shared/lib/rate-limit", () => ({ rateLimit: vi.fn() }));

const checkDedupe = vi.fn();
vi.mock("@/shared/lib/dedupe/check-dedupe", () => ({
  checkDedupe: (...a: unknown[]) => checkDedupe(...a),
}));
const notifyByRoles = vi.fn();
vi.mock("@/modules/notifications/notifier", () => ({
  notifyByRoles: (...a: unknown[]) => notifyByRoles(...a),
}));
const resolverDuenoCliente = vi.fn();
vi.mock("@/modules/leads/dueno-cliente", () => ({
  resolverDuenoCliente: (...a: unknown[]) => resolverDuenoCliente(...a),
}));

const revalidatePath = vi.fn((p: string) => {
  orden.push(`revalidate:${p}`);
});
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
const redirect = vi.fn((url: string) => {
  orden.push(`redirect:${url}`);
  const e = new Error("NEXT_REDIRECT") as Error & { digest: string };
  e.digest = `NEXT_REDIRECT;replace;${url};307;`;
  throw e;
});
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }));

import {
  createCustomerAction,
  createCustomerReturningIdAction,
  createCustomerSafeAction,
} from "./actions";

const LEAD_ID = "11111111-1111-4111-8111-111111111111";

function fd(campos: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
}

const PARTICULAR = {
  party_kind: "individual",
  is_autonomo: "false",
  legal_name: "",
  trade_name: "",
  first_name: "Marta",
  last_name: "Ferrer",
  tax_id: "12345678Z",
  email: "marta@example.com",
  phone_primary: "+34 612 345 678",
  phone_secondary: "",
  notes: "Llamar por la tarde",
};

function insertDe(tabla: string, cliente: "server" | "admin" = "server") {
  const c = consultas.find(
    (x) => x.tabla === tabla && x.cliente === cliente && x.ops.some((o) => o.metodo === "insert"),
  );
  return c?.ops.find((o) => o.metodo === "insert")?.args[0] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  consultas.length = 0;
  orden.length = 0;
  vi.clearAllMocks();
  checkDedupe.mockResolvedValue([]);
  resolverDuenoCliente.mockResolvedValue("u-1");
  resolverServer = (c) =>
    c.tabla === "customers" ? { data: { id: "cli-1" }, error: null } : { data: null, error: null };
  resolverAdmin = (c) =>
    c.tabla === "leads" && c.ops.some((o) => o.metodo === "select")
      ? { data: { id: LEAD_ID, assigned_user_id: "u-9", created_by: "u-9" }, error: null }
      : { data: null, error: null };
});

describe("createCustomerAction (alta clásica) — comportamiento fijado", () => {
  it("alta directa: guarda, crea el evento, avisa, revalida /clientes y redirige a la ficha", async () => {
    await expect(createCustomerAction(fd(PARTICULAR))).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });

    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith("/clientes/cli-1");
    expect(revalidatePath).toHaveBeenCalledWith("/clientes");
    expect(orden.indexOf("revalidate:/clientes")).toBeLessThan(orden.indexOf("redirect:/clientes/cli-1"));

    const fila = insertDe("customers")!;
    expect(fila).toMatchObject({
      company_id: "co-1",
      party_kind: "individual",
      is_autonomo: false,
      first_name: "Marta",
      last_name: "Ferrer",
      tax_id: "12345678Z",
      email: "marta@example.com",
      notes: "Llamar por la tarde",
      source_lead_id: null,
      assigned_user_id: "u-1",
      created_by: "u-1",
      legal_name: null,
      phone_secondary: null,
    });
    expect(typeof fila.assigned_at).toBe("string");

    expect(insertDe("events")).toEqual({
      company_id: "co-1",
      subject_type: "customer",
      subject_id: "cli-1",
      kind: "customer.created",
      payload: { from_lead: null },
      actor_user_id: "u-1",
    });
    expect(notifyByRoles).toHaveBeenCalledWith("co-1", ["company_admin", "commercial_director"], {
      kind: "customer.created",
      severity: "info",
      title: "Nuevo cliente",
      body: "Marta Ferrer",
      subject_type: "customer",
      subject_id: "cli-1",
      action_url: "/clientes/cli-1",
    });
    // Sin lead: no toca leads ni direcciones.
    expect(consultas.some((c) => c.tabla === "leads" || c.tabla === "addresses")).toBe(false);
  });

  it("dedupe que bloquea: devuelve el aviso legible y no guarda ni redirige", async () => {
    checkDedupe.mockResolvedValue([
      { field: "tax_id", entity: "customer", display_name: "Otra Persona", assigned_user_id: "u-lara", assigned_user_name: "Lara", visible: true },
    ]);
    const r = await createCustomerAction(fd(PARTICULAR));
    expect(r).toEqual({
      ok: false,
      error: 'Duplicado: ese DNI/CIF ya está en el cliente "Otra Persona" (lo lleva Lara). Ábrelo desde el aviso «Ya existe».',
    });
    expect(redirect).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(consultas).toHaveLength(0);
    expect(checkDedupe).toHaveBeenCalledWith({
      tax_id: "12345678Z",
      email: "marta@example.com",
      phone: "+34 612 345 678",
      exclude: undefined,
    });
  });

  it("desde lead: dueño del lead, lead convertido, direcciones movidas, sin aviso y misma redirección", async () => {
    resolverDuenoCliente.mockResolvedValue("u-9");
    await expect(
      createCustomerAction(fd({ ...PARTICULAR, source_lead_id: LEAD_ID })),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });

    expect(redirect).toHaveBeenCalledWith("/clientes/cli-1");
    expect(checkDedupe).toHaveBeenCalledWith(
      expect.objectContaining({ exclude: { entity: "lead", id: LEAD_ID } }),
    );
    const updates = consultas.filter(
      (c) => c.cliente === "admin" && c.ops.some((o) => o.metodo === "update"),
    );
    const upd = (tabla: string) =>
      updates.find((c) => c.tabla === tabla)?.ops.find((o) => o.metodo === "update")?.args[0];
    expect(upd("customers")).toEqual({ assigned_user_id: "u-9" });
    expect(upd("leads")).toMatchObject({ status: "converted", converted_to_customer_id: "cli-1" });
    expect(upd("addresses")).toEqual({ customer_id: "cli-1", lead_id: null });
    expect(insertDe("events")).toMatchObject({ payload: { from_lead: LEAD_ID } });
    expect(notifyByRoles).not.toHaveBeenCalled();
  });

  it("autónomo y empresa: is_autonomo solo cuenta en company", async () => {
    await createCustomerAction(
      fd({ ...PARTICULAR, party_kind: "company", is_autonomo: "true", legal_name: "Marta Ferrer" }),
    ).catch(() => undefined);
    expect(insertDe("customers")).toMatchObject({ party_kind: "company", is_autonomo: true });
  });

  it("error de BD al insertar: lanza (no redirige)", async () => {
    resolverServer = (c) =>
      c.tabla === "customers" ? { data: null, error: { message: "boom" } } : { data: null, error: null };
    await expect(createCustomerAction(fd(PARTICULAR))).rejects.toEqual({ message: "boom" });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("createCustomerSafeAction — sigue igual", () => {
  it("relanza la redirección de éxito", async () => {
    await expect(createCustomerSafeAction(fd(PARTICULAR))).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });
    expect(redirect).toHaveBeenCalledWith("/clientes/cli-1");
  });

  it("devuelve el duplicado como dato", async () => {
    checkDedupe.mockResolvedValue([{ field: "tax_id", entity: "lead", display_name: "X", visible: true }]);
    expect(await createCustomerSafeAction(fd(PARTICULAR))).toEqual({
      ok: false,
      error: 'Duplicado: ese DNI/CIF ya está en el lead "X". Ábrelo desde el aviso «Ya existe».',
    });
  });
});

describe("createCustomerReturningIdAction — núcleo sin redirección (asistente)", () => {
  it("devuelve el id con los mismos efectos y sin redirigir", async () => {
    const r = await createCustomerReturningIdAction(fd(PARTICULAR));
    expect(r).toEqual({ ok: true, customer_id: "cli-1" });
    expect(redirect).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/clientes");
    expect(insertDe("customers")).toMatchObject({ assigned_user_id: "u-1", created_by: "u-1" });
    expect(insertDe("events")).toMatchObject({ kind: "customer.created", subject_id: "cli-1" });
    expect(notifyByRoles).toHaveBeenCalledTimes(1);
  });

  it("devuelve el duplicado y los fallos como dato", async () => {
    checkDedupe.mockResolvedValue([{ field: "tax_id", entity: "customer", display_name: "", id: "", assigned_user_id: "u-otro", assigned_user_name: "Luis", visible: false }]);
    expect(await createCustomerReturningIdAction(fd(PARTICULAR))).toEqual({
      ok: false,
      error: 'Duplicado: ese DNI/CIF ya está en un cliente que lleva otro comercial (Luis). Pide el traspaso desde el aviso «Ya existe».',
    });
    checkDedupe.mockResolvedValue([]);
    resolverServer = () => ({ data: null, error: { message: "boom" } });
    expect(await createCustomerReturningIdAction(fd(PARTICULAR))).toEqual({ ok: false, error: "boom" });
  });
});
