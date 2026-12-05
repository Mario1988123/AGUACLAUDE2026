import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Alta a distancia en el servidor (fases 5 y 6): la firma de este flujo NO
 * lanza los efectos post-firma; la confirmación de la oficina SÍ, y deja el
 * lead mínimo cerrado y fuera de las listas. BD de mentira que registra cada
 * consulta.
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
      for (const m of ["select", "insert", "update", "delete", "eq", "is", "in", "not", "neq", "order", "limit", "gte", "lte"]) {
        cadena[m] = (...args: unknown[]) => {
          c.ops.push({ metodo: m, args });
          return cadena;
        };
      }
      cadena.single = () => Promise.resolve(resolver(c));
      cadena.maybeSingle = () => Promise.resolve(resolver(c));
      cadena.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(resolver(c)).then(ok, ko);
      return cadena;
    },
    storage: { from: () => ({ remove: vi.fn(async () => ({ error: null })) }) },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
const runPostSignSideEffects = vi.fn(async () => undefined);
vi.mock("@/modules/contracts/post-sign", () => ({
  runPostSignSideEffects: (...a: unknown[]) => runPostSignSideEffects(...(a as [])),
}));
const activarContratoSiYaInstalado = vi.fn(async () => undefined);
vi.mock("@/modules/contracts/activacion-al-instalar-servidor", () => ({
  activarContratoSiYaInstalado: (...a: unknown[]) => activarContratoSiYaInstalado(...(a as [])),
}));
const registrarEventoFirmaSeguro = vi.fn(async () => undefined);
vi.mock("./eventos-servidor", () => ({
  registrarEventoFirmaSeguro: (...a: unknown[]) => registrarEventoFirmaSeguro(...(a as [])),
  registrarEventoFirma: vi.fn(),
}));
const notifyByRoles = vi.fn(async () => undefined);
vi.mock("@/modules/notifications/notifier", () => ({
  notifyByRoles: (...a: unknown[]) => notifyByRoles(...(a as [])),
}));

const SOBRE_FIRMADO = {
  id: "s-1",
  company_id: "co-1",
  tipo: "alta",
  contract_id: "ct-1",
  customer_id: "cu-1",
  lead_id: "le-1",
  proposal_id: "pr-1",
  codigo: "FR-2026-ABCDEF",
  estado: "firmado",
  signer_email: "ana@correo.es",
  signer_name: "Ana Pérez",
  sent_at: "2026-12-04T10:00:00Z",
  sent_by_user_id: "com-1",
  opened_at: "2026-12-04T11:00:00Z",
  signed_at: "2026-12-05T09:00:00Z",
  expires_at: "2026-12-11T10:00:00Z",
  cancelled_at: null,
  confirmado_at: null,
  rechazado_at: null,
  avisos: [],
  plantilla: {},
  condiciones_snapshot: null,
};

function updatesDe(tabla: string): Array<Record<string, unknown>> {
  return consultas
    .filter((c) => c.tabla === tabla)
    .flatMap((c) => c.ops.filter((o) => o.metodo === "update").map((o) => o.args[0] as Record<string, unknown>));
}

function filtroEq(c: Consulta, campo: string): unknown {
  return c.ops.find((o) => o.metodo === "eq" && o.args[0] === campo)?.args[1];
}

beforeEach(() => {
  consultas = [];
  vi.clearAllMocks();
});

function resolverAlta(sobre: Record<string, unknown> | null) {
  resolver = (c) => {
    const esUpdate = c.ops.some((o) => o.metodo === "update");
    if (c.tabla === "contract_remote_signatures" && !esUpdate) return { data: sobre, error: null };
    if (c.tabla === "contract_remote_signatures" && esUpdate) return { data: [{ id: "s-1" }], error: null };
    if (c.tabla === "contracts" && !esUpdate) return { data: { status: "signed" }, error: null };
    if (c.tabla === "documents") return { data: [], error: null };
    return { data: esUpdate ? [{ id: "x" }] : null, error: null };
  };
}

describe("firma del cliente", () => {
  it("en un ALTA no lanza stock, instalación, cartera ni puntos", async () => {
    const { efectosTrasFirmaRemota } = await import("./efectos-servidor");
    const r = await efectosTrasFirmaRemota({ tipo: "alta", contractId: "ct-1", companyId: "co-1", estadoContrato: "signed" });
    expect(r.lanzados).toBe(false);
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
    expect(activarContratoSiYaInstalado).not.toHaveBeenCalled();
  });

  it("en la firma a distancia de un contrato de siempre los lanza como antes", async () => {
    const { efectosTrasFirmaRemota } = await import("./efectos-servidor");
    const r = await efectosTrasFirmaRemota({ tipo: "contrato", contractId: "ct-9", companyId: "co-1", estadoContrato: "signed" });
    expect(r.lanzados).toBe(true);
    expect(runPostSignSideEffects).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: "ct-9", companyId: "co-1", sendWelcomeEmail: false }),
    );
    expect(activarContratoSiYaInstalado).toHaveBeenCalledTimes(1);
  });

  it("tras firmar un alta: cliente pendiente de confirmación y aviso a la oficina, sin efectos", async () => {
    resolverAlta(null);
    const { trasFirmarAlta } = await import("./alta-servidor");
    await trasFirmarAlta(fakeDb(), { ...SOBRE_FIRMADO, estado: "datos_completos", signed_at: null } as never, {
      firmaPng: "data:image/png;base64,AAA",
      geoObtenida: false,
      geoMotivo: "Denegada por el firmante",
      comunicaciones: false,
      ip: "1.2.3.4",
      ciudad: "Madrid",
    });
    expect(updatesDe("customers")).toContainEqual({ alta_remota_estado: "pendiente_confirmacion" });
    const avisos = updatesDe("contract_remote_signatures").find((u) => "avisos" in u)?.avisos as Array<{ tipo: string }>;
    expect(avisos.map((a) => a.tipo)).toContain("ubicacion");
    expect(notifyByRoles).toHaveBeenCalledWith(
      "co-1",
      ["company_admin", "commercial_director"],
      expect.objectContaining({ action_url: "/altas-por-confirmar" }),
    );
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
  });
});

describe("confirmación de la oficina", () => {
  it("lanza los efectos post-firma, confirma contrato y cliente, y el lead mínimo desaparece", async () => {
    resolverAlta(SOBRE_FIRMADO);
    const { confirmarAltaNucleo } = await import("./alta-servidor");
    const r = await confirmarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1" });
    expect(r).toEqual({ ok: true });

    expect(runPostSignSideEffects).toHaveBeenCalledTimes(1);
    expect(runPostSignSideEffects).toHaveBeenCalledWith(expect.objectContaining({ contractId: "ct-1", companyId: "co-1" }));

    expect(updatesDe("contracts")).toContainEqual(expect.objectContaining({ confirmacion_estado: "confirmado", confirmado_por: "adm-1" }));
    expect(updatesDe("customers")).toContainEqual({ alta_remota_estado: "confirmado" });

    const lead = consultas.find((c) => c.tabla === "leads" && c.ops.some((o) => o.metodo === "update"))!;
    expect(filtroEq(lead, "id")).toBe("le-1");
    expect(filtroEq(lead, "company_id")).toBe("co-1");
    const cambios = lead.ops.find((o) => o.metodo === "update")!.args[0] as Record<string, unknown>;
    expect(cambios).toMatchObject({ status: "converted", converted_to_customer_id: "cu-1" });
    expect(cambios.deleted_at).toBeTruthy();

    expect(registrarEventoFirmaSeguro).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tipo: "confirmado" }));
  });

  it("no confirma dos veces ni un alta sin firmar (y entonces no lanza nada)", async () => {
    resolverAlta({ ...SOBRE_FIRMADO, estado: "confirmado", confirmado_at: "2026-12-05T10:00:00Z" });
    const { confirmarAltaNucleo } = await import("./alta-servidor");
    const r1 = await confirmarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1" });
    expect(r1.ok).toBe(false);

    resolverAlta({ ...SOBRE_FIRMADO, estado: "datos_completos", signed_at: null });
    const r2 = await confirmarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1" });
    expect(r2.ok).toBe(false);
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
    expect(updatesDe("leads")).toHaveLength(0);
  });

  it("si otra persona decidió a la vez, no lanza efectos", async () => {
    resolverAlta(SOBRE_FIRMADO);
    const base = resolver;
    resolver = (c) =>
      c.tabla === "contract_remote_signatures" && c.ops.some((o) => o.metodo === "update") ? { data: [], error: null } : base(c);
    const { confirmarAltaNucleo } = await import("./alta-servidor");
    const r = await confirmarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1" });
    expect(r.ok).toBe(false);
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
  });

  it("rechazar: cancela el contrato, NO lanza efectos y el lead se queda", async () => {
    resolverAlta(SOBRE_FIRMADO);
    const { rechazarAltaNucleo } = await import("./alta-servidor");
    const r = await rechazarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1", motivo: "DNI de otra persona" });
    expect(r).toEqual({ ok: true });
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
    expect(updatesDe("contracts")).toContainEqual(
      expect.objectContaining({ status: "cancelled", confirmacion_estado: "rechazado" }),
    );
    expect(updatesDe("customers")).toContainEqual({ alta_remota_estado: "rechazado" });
    expect(updatesDe("leads")).toHaveLength(0);
    // El documento firmado y sus evidencias se conservan: nada se borra.
    expect(consultas.some((c) => c.ops.some((o) => o.metodo === "delete"))).toBe(false);
  });
});
