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
      for (const m of ["select", "insert", "update", "delete", "eq", "is", "in", "not", "neq", "order", "limit", "gte", "lte", "gt", "contains", "range"]) {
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

  it("rechazar: cancela el contrato, NO lanza efectos y el lead se queda, BLOQUEADO", async () => {
    resolverAlta(SOBRE_FIRMADO);
    const { rechazarAltaNucleo } = await import("./alta-servidor");
    const r = await rechazarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1", motivo: "DNI de otra persona" });
    expect(r).toEqual({ ok: true });
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
    expect(updatesDe("contracts")).toContainEqual(
      expect.objectContaining({ status: "cancelled", confirmacion_estado: "rechazado" }),
    );
    expect(updatesDe("customers")).toContainEqual({ alta_remota_estado: "rechazado" });
    // Mario 2026-12-05: el lead no se borra ni se convierte, queda bloqueado.
    const leads = updatesDe("leads");
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ bloqueado_por: "adm-1", bloqueado_motivo: "Alta a distancia rechazada: DNI de otra persona" });
    expect(leads[0]!.bloqueado_at).toBeTruthy();
    expect(leads[0]).not.toHaveProperty("deleted_at");
    // El documento firmado y sus evidencias se conservan: nada se borra.
    expect(consultas.some((c) => c.ops.some((o) => o.metodo === "delete"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Mario 2026-12-05 (segunda tanda)
// ---------------------------------------------------------------------------
const crearContratoDesdePropuestaNucleo = vi.fn(async () => ({ contractId: "ct-x" }));
vi.mock("@/modules/contracts/crear-desde-propuesta-nucleo", () => ({
  crearContratoDesdePropuestaNucleo: (...a: unknown[]) => crearContratoDesdePropuestaNucleo(...(a as [])),
}));
vi.mock("@/shared/lib/dedupe/buscar", () => ({ buscarDuplicados: async () => [] }));
vi.mock("@/modules/mailing/encryption", () => ({ encryptSecret: () => "cifrado", decryptSecret: () => "{}" }));
vi.mock("@/modules/leads/dueno-cliente", () => ({ resolverDuenoCliente: async () => "com-1" }));

const COND_PRUEBA = {
  plan: "free_trial",
  lineas: [{ product_id: "pr-osmo", nombre: "Ósmosis Basic", cantidad: 2 }],
  duracion_dias: 10,
  condiciones_texto: "CONDICIONES",
  disponibilidad: null,
  notas: null,
  nombre_previsto: null,
  telefono_previsto: null,
  party_kind_previsto: null,
};

const SOBRE_PRUEBA_FIRMADO = {
  ...SOBRE_FIRMADO,
  contract_id: null,
  proposal_id: null,
  direccion_id: "dir-1",
  free_trial_id: null,
  condiciones_snapshot: COND_PRUEBA,
};

function insertsDe(tabla: string): unknown[] {
  return consultas
    .filter((c) => c.tabla === tabla)
    .flatMap((c) => c.ops.filter((o) => o.metodo === "insert").map((o) => o.args[0]));
}

describe("prueba gratuita a distancia", () => {
  it("«Tus datos» crea cliente y dirección, pero NO propuesta ni contrato", async () => {
    resolver = (c) => {
      const esUpdate = c.ops.some((o) => o.metodo === "update");
      const esInsert = c.ops.some((o) => o.metodo === "insert");
      if (c.tabla === "contract_remote_signatures") return { data: esUpdate ? [{ id: "s-1" }] : null, error: null };
      if (c.tabla === "customers" && esInsert) return { data: { id: "cu-nuevo" }, error: null };
      if (c.tabla === "addresses" && esInsert) return { data: { id: "dir-nueva" }, error: null };
      return { data: esUpdate ? [{ id: "x" }] : null, error: null };
    };
    const { guardarDatosAltaNucleo } = await import("./alta-servidor");
    const { leerDatosAlta, validarDatosAlta } = await import("./alta");
    const v = validarDatosAlta(
      leerDatosAlta({
        party_kind: "individual",
        first_name: "Ana",
        last_name: "Pérez",
        tax_id: "12345678Z",
        phone: "612345678",
        direccion: { street: "Mayor", postal_code: "28001", city: "Madrid", province: "Madrid" },
      }),
      { formaPago: null },
    );
    if (!v.ok) throw new Error("datos de prueba no válidos");
    const r = await guardarDatosAltaNucleo(
      fakeDb(),
      { ...SOBRE_PRUEBA_FIRMADO, signed_at: null, estado: "verificado", customer_id: null, direccion_id: null, datos_guardados_at: null } as never,
      v.datos,
      { ip: "1.2.3.4", userAgent: "test" },
    );
    expect(r).toMatchObject({ ok: true, contractId: null });
    expect(crearContratoDesdePropuestaNucleo).not.toHaveBeenCalled();
    expect(consultas.some((c) => c.tabla === "proposals")).toBe(false);
    expect(consultas.some((c) => c.tabla === "contracts")).toBe(false);
    expect(consultas.some((c) => c.tabla === "customer_bank_accounts")).toBe(false);
    expect(updatesDe("contract_remote_signatures")).toContainEqual(
      expect.objectContaining({ customer_id: "cu-nuevo", direccion_id: "dir-nueva", estado: "datos_completos" }),
    );
  });

  it("al CONFIRMAR crea la prueba (borrador, a nombre del cliente, del comercial) sin contrato ni efectos", async () => {
    resolver = (c) => {
      const esUpdate = c.ops.some((o) => o.metodo === "update");
      const esInsert = c.ops.some((o) => o.metodo === "insert");
      if (c.tabla === "contract_remote_signatures" && !esUpdate) return { data: SOBRE_PRUEBA_FIRMADO, error: null };
      if (c.tabla === "contract_remote_signatures") return { data: [{ id: "s-1" }], error: null };
      if (c.tabla === "products") return { data: [], error: null }; // ningún producto marcado: valen todos
      if (c.tabla === "free_trials" && esInsert) return { data: { id: "ft-1" }, error: null };
      if (c.tabla === "user_profiles") return { data: { full_name: "Luis Comercial" }, error: null };
      return { data: esUpdate ? [{ id: "x" }] : null, error: null };
    };
    const { confirmarAltaNucleo } = await import("./alta-servidor");
    const r = await confirmarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1" });
    expect(r).toEqual({ ok: true });

    const prueba = insertsDe("free_trials")[0] as Record<string, unknown>;
    expect(prueba).toMatchObject({
      company_id: "co-1",
      customer_id: "cu-1",
      lead_id: null,
      installation_address_id: "dir-1",
      status: "draft",
      duration_days: 10,
      created_by: "com-1",
    });
    expect(insertsDe("free_trial_items")[0]).toEqual([
      { free_trial_id: "ft-1", company_id: "co-1", product_id: "pr-osmo", product_name_snapshot: "Ósmosis Basic", quantity: 2 },
    ]);
    expect(updatesDe("contract_remote_signatures")).toContainEqual({ free_trial_id: "ft-1" });
    // Aviso a quien agenda, como al crearla un comercial.
    expect(notifyByRoles).toHaveBeenCalledWith(
      "co-1",
      ["company_admin", "technical_director"],
      expect.objectContaining({ action_url: "/pruebas-gratuitas/ft-1#agendar" }),
    );
    // Sin contrato ni efectos de contrato.
    expect(consultas.some((c) => c.tabla === "contracts")).toBe(false);
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
    // Cliente confirmado y lead mínimo fuera.
    expect(updatesDe("customers")).toContainEqual({ alta_remota_estado: "confirmado" });
    expect(updatesDe("leads")[0]).toMatchObject({ status: "converted", converted_to_customer_id: "cu-1" });
  });

  it("si la prueba no se puede crear, deshace la confirmación y no toca cliente ni lead", async () => {
    resolver = (c) => {
      const esUpdate = c.ops.some((o) => o.metodo === "update");
      const esInsert = c.ops.some((o) => o.metodo === "insert");
      if (c.tabla === "contract_remote_signatures" && !esUpdate) return { data: SOBRE_PRUEBA_FIRMADO, error: null };
      if (c.tabla === "contract_remote_signatures") return { data: [{ id: "s-1" }], error: null };
      if (c.tabla === "products") return { data: [], error: null };
      if (c.tabla === "free_trials" && esInsert) return { data: null, error: { message: "fallo" } };
      return { data: esUpdate ? [{ id: "x" }] : null, error: null };
    };
    const { confirmarAltaNucleo } = await import("./alta-servidor");
    const r = await confirmarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1" });
    expect(r.ok).toBe(false);
    expect(updatesDe("contract_remote_signatures")).toContainEqual({ estado: "firmado", confirmado_at: null, confirmado_por: null });
    expect(updatesDe("customers")).toHaveLength(0);
    expect(updatesDe("leads")).toHaveLength(0);
  });

  it("rechazar una prueba: no crea prueba y bloquea el lead", async () => {
    resolverAlta(SOBRE_PRUEBA_FIRMADO);
    const { rechazarAltaNucleo } = await import("./alta-servidor");
    const r = await rechazarAltaNucleo(fakeDb(), { companyId: "co-1", sobreId: "s-1", usuarioId: "adm-1", motivo: "No es zona" });
    expect(r).toEqual({ ok: true });
    expect(insertsDe("free_trials")).toHaveLength(0);
    expect(updatesDe("leads")[0]).toMatchObject({ bloqueado_por: "adm-1" });
  });
});

describe("alta firmada: anular y corregir antes de decidir", () => {
  it("anular una firmada cancela el contrato y da de baja el cliente de este envío", async () => {
    resolverAlta(null);
    const { anularAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await anularAltaFirmadaNucleo(fakeDb(), {
      companyId: "co-1",
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      motivo: "Se equivocó de equipo",
    });
    expect(r).toEqual({ ok: true });
    expect(updatesDe("contract_remote_signatures")[0]).toMatchObject({ estado: "anulado", anulado_por: "com-1" });
    expect(updatesDe("contracts")).toContainEqual(expect.objectContaining({ status: "cancelled", cancelled_by_user_id: "com-1" }));
    const baja = consultas.find((c) => c.tabla === "customers" && c.ops.some((o) => o.metodo === "update"))!;
    expect(filtroEq(baja, "alta_remota_sobre_id")).toBe("s-1");
    expect((baja.ops.find((o) => o.metodo === "update")!.args[0] as Record<string, unknown>).deleted_at).toBeTruthy();
    expect(registrarEventoFirmaSeguro).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tipo: "anulado", datos: { motivo: "Se equivocó de equipo", tras_firma: true } }),
    );
    expect(runPostSignSideEffects).not.toHaveBeenCalled();
    // El documento firmado se conserva.
    expect(consultas.some((c) => c.ops.some((o) => o.metodo === "delete"))).toBe(false);
  });

  it("no se anula ni se corrige una vez decidida (confirmada o rechazada)", async () => {
    resolverAlta(null);
    const { anularAltaFirmadaNucleo, corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    for (const decidida of [
      { ...SOBRE_FIRMADO, estado: "confirmado", confirmado_at: "2026-12-05T10:00:00Z" },
      { ...SOBRE_FIRMADO, estado: "rechazado", rechazado_at: "2026-12-05T10:00:00Z" },
    ]) {
      const a = await anularAltaFirmadaNucleo(fakeDb(), { companyId: "co-1", sobre: decidida as never, usuarioId: "com-1", motivo: "x x x" });
      expect(a.ok).toBe(false);
      const c = await corregirAltaFirmadaNucleo(fakeDb(), {
        sobre: decidida as never,
        usuarioId: "com-1",
        usuarioNombre: null,
        propuesta: {} as never,
        volverAFirmar: false,
      });
      expect(c.ok).toBe(false);
    }
    expect(consultas.filter((c) => c.ops.some((o) => o.metodo === "update"))).toHaveLength(0);
  });

  const CLIENTE = {
    id: "cu-1",
    party_kind: "individual",
    first_name: "Ana",
    last_name: "Pérez",
    legal_name: null,
    tax_id: "12345678Z",
    phone_primary: "+34612345678",
    alta_remota_sobre_id: "s-1",
  };
  const DIRECCION = {
    id: "dir-1",
    street_type: "calle",
    street: "Mayor",
    street_number: "1",
    floor: null,
    door: null,
    postal_code: "28001",
    city: "Madrid",
    province: "Madrid",
  };
  function resolverCorreccion(cliente: Record<string, unknown>, o: { mandatoActivo?: boolean } = {}) {
    resolver = (c) => {
      const esUpdate = c.ops.some((op) => op.metodo === "update");
      const esInsert = c.ops.some((op) => op.metodo === "insert");
      // Búsqueda de otro cliente con el mismo DNI/CIF: ninguno.
      if (c.tabla === "customers" && c.ops.some((op) => op.metodo === "neq")) return { data: [], error: null };
      if (c.tabla === "customers" && !esUpdate) return { data: cliente, error: null };
      if (c.tabla === "sepa_mandates" && !esUpdate) return { data: o.mandatoActivo ? [{ id: "m-1" }] : [], error: null };
      if (c.tabla === "customer_bank_accounts" && !esUpdate && !esInsert) {
        return { data: [{ id: "cb-1", iban: "ES7921000813610123456789", account_holder_name: "Ana Pérez" }], error: null };
      }
      if (c.tabla === "addresses" && !esUpdate) return { data: DIRECCION, error: null };
      return { data: esUpdate ? [{ id: "x" }] : null, error: null };
    };
  }
  const propuesta = (cambios: Record<string, unknown>) => ({
    party_kind: "individual",
    first_name: "Ana",
    last_name: "Pérez",
    legal_name: "",
    tax_id: "12345678Z",
    phone: "612345678",
    iban: "",
    direccion: { street_type: "calle", street: "Mayor", street_number: "1", floor: "", door: "", postal_code: "28001", city: "Madrid", province: "Madrid" },
    ...cambios,
  });

  it("corregir el teléfono: se aplica, queda en la pista y como aviso; el documento no se toca", async () => {
    resolverCorreccion(CLIENTE);
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: "Luis",
      propuesta: propuesta({ phone: "698765432" }) as never,
      volverAFirmar: false,
    });
    expect(r).toEqual({ ok: true, campos: ["phone"] });
    expect(updatesDe("customers")).toContainEqual({ phone_primary: "+34698765432" });
    const avisos = updatesDe("contract_remote_signatures").find((u) => "avisos" in u)?.avisos as Array<{ tipo: string }>;
    expect(avisos.map((a) => a.tipo)).toContain("correccion");
    expect(registrarEventoFirmaSeguro).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tipo: "datos_corregidos", actor: "empresa", actorUserId: "com-1" }),
    );
    // Nada de documentos ni de contrato.
    expect(consultas.some((c) => c.tabla === "documents" || c.tabla === "contracts")).toBe(false);
  });

  it("corregir el DNI sin volver a firmar: se aplica y la pista guarda antes y después enmascarados", async () => {
    resolverCorreccion(CLIENTE);
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: null,
      propuesta: propuesta({ tax_id: "87654321X", phone: "698765432" }) as never,
      volverAFirmar: false,
    });
    expect(r).toEqual({ ok: true, campos: ["tax_id", "phone"] });
    expect(updatesDe("customers")).toContainEqual({ phone_primary: "+34698765432", tax_id: "87654321X" });
    expect(registrarEventoFirmaSeguro).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tipo: "datos_corregidos",
        datos: expect.objectContaining({ volver_a_firmar: false, documento: { antes: "*****678Z", despues: "*****321X" } }),
      }),
    );
    expect(consultas.some((c) => c.tabla === "documents")).toBe(false);
  });

  it("si cambia el titular, volver a firmar es obligatorio aunque se pida que no", async () => {
    resolverCorreccion(CLIENTE);
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: null,
      propuesta: propuesta({ first_name: "María", phone: "698765432" }) as never,
      volverAFirmar: false,
    });
    expect(r).toMatchObject({ ok: false, requiere_reenvio: true, obligatorio: true, campos: ["first_name"] });
    expect(consultas.filter((c) => c.ops.some((o) => o.metodo === "update" || o.metodo === "insert"))).toHaveLength(0);
  });

  it("si quien corrige elige volver a firmar, no se aplica nada", async () => {
    resolverCorreccion(CLIENTE);
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: null,
      propuesta: propuesta({ phone: "698765432" }) as never,
      volverAFirmar: true,
    });
    expect(r).toMatchObject({ ok: false, requiere_reenvio: true, obligatorio: false });
    expect(consultas.filter((c) => c.ops.some((o) => o.metodo === "update" || o.metodo === "insert"))).toHaveLength(0);
  });

  it("IBAN con el mandato SEPA ya firmado: obligatorio volver a firmar", async () => {
    resolverCorreccion(CLIENTE, { mandatoActivo: true });
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: null,
      propuesta: propuesta({ iban: "ES9121000418450200051332" }) as never,
      volverAFirmar: false,
    });
    expect(r).toMatchObject({ ok: false, requiere_reenvio: true, obligatorio: true, campos: ["iban"] });
    expect(consultas.filter((c) => c.ops.some((o) => o.metodo === "update" || o.metodo === "insert"))).toHaveLength(0);
  });

  it("IBAN sin mandato firmado: cambia la cuenta y el mandato en borrador; IBAN enmascarado en la pista", async () => {
    resolverCorreccion(CLIENTE);
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: null,
      propuesta: propuesta({ iban: "ES91 2100 0418 4502 0005 1332" }) as never,
      volverAFirmar: false,
    });
    expect(r).toEqual({ ok: true, campos: ["iban"] });
    expect(insertsDe("customer_bank_accounts")[0]).toMatchObject({ iban: "ES9121000418450200051332", is_primary: true });
    expect(updatesDe("sepa_mandates")).toContainEqual({ debtor_iban: "ES9121000418450200051332" });
    const borrador = consultas.find((c) => c.tabla === "sepa_mandates" && c.ops.some((o) => o.metodo === "update"))!;
    expect(filtroEq(borrador, "status")).toBe("draft");
    expect(registrarEventoFirmaSeguro).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        datos: expect.objectContaining({ iban: { antes: "ES79****************6789", despues: "ES91****************1332" } }),
      }),
    );
  });

  it("una ficha que ya existía antes del envío no se corrige desde aquí", async () => {
    resolverCorreccion({ ...CLIENTE, alta_remota_sobre_id: null });
    const { corregirAltaFirmadaNucleo } = await import("./alta-servidor");
    const r = await corregirAltaFirmadaNucleo(fakeDb(), {
      sobre: SOBRE_FIRMADO as never,
      usuarioId: "com-1",
      usuarioNombre: null,
      propuesta: propuesta({ phone: "698765432" }) as never,
      volverAFirmar: false,
    });
    expect(r.ok).toBe(false);
    expect(consultas.filter((c) => c.ops.some((o) => o.metodo === "update"))).toHaveLength(0);
  });
});
