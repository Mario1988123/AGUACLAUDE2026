import { describe, expect, it } from "vitest";
import { firmasQueFaltan } from "@/modules/contracts/firmas-dibujadas";
import {
  consentimientosAFirmar,
  entradaPreferencia,
  estadoInicialFirma,
  faseFirma,
  firmasAGuardar,
  firmasPendientes,
  planFirma,
  queFaltaPaso4,
  textoPreferencia,
  validarFirma,
  type ContextoPreFirma,
  type EstadoFirma,
  type FirmaGuardada,
} from "./paso-firma";

const ctxContado: ContextoPreFirma = {
  cliente: { party_kind: "individual", is_autonomo: false, tax_id: "12345678Z", email: "a@b.es", phone_primary: "600000000" },
  direccion: { street: "Mayor", postal_code: "28001", city: "Madrid" },
  banco: null,
  tieneFotoDni: false,
  plan: "cash",
};
const ctxAlquilerSinNada: ContextoPreFirma = { ...ctxContado, direccion: null, banco: null, plan: "rental" };

const guardadaCliente: FirmaGuardada = {
  rol: "customer",
  nombre: "Ana Pérez",
  documento: "12345678Z",
  imagen: "data:image/png;base64,AAA",
  fecha: "2026-12-01T10:00:00Z",
};

function estado(over: Partial<EstadoFirma> = {}): EstadoFirma {
  const base = estadoInicialFirma({
    guardadas: [],
    nombreCliente: "Ana Pérez",
    documentoCliente: "12345678Z",
    nombreComercial: "Luis Comercial",
    preferencia: null,
  });
  return { ...base, ...over };
}

const dibujado = (e: EstadoFirma): EstadoFirma => ({
  ...e,
  cliente: { ...e.cliente, dibujo: "data:image/png;base64,C" },
  comercial: { ...e.comercial, dibujo: "data:image/png;base64,R" },
});

describe("firmasPendientes: paridad con firmasQueFaltan (contracts/firmas-dibujadas.ts)", () => {
  const casos: Array<Array<{ signer_role: string; signature_data_url: string | null }>> = [
    [],
    [{ signer_role: "customer", signature_data_url: "data:x" }],
    [{ signer_role: "representative", signature_data_url: "data:x" }],
    [
      { signer_role: "customer", signature_data_url: null },
      { signer_role: "representative", signature_data_url: "data:x" },
    ],
    [
      { signer_role: "customer", signature_data_url: "data:x" },
      { signer_role: "representative", signature_data_url: "data:y" },
    ],
  ];
  for (const filas of casos) {
    it(`da lo mismo con ${JSON.stringify(filas.map((f) => [f.signer_role, Boolean(f.signature_data_url)]))}`, async () => {
      const admin = {
        from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: filas, error: null }) }) }),
      };
      expect(firmasPendientes(filas)).toEqual(await firmasQueFaltan(admin, "c1"));
    });
  }
});

describe("planFirma", () => {
  it("solo admite los planes de la pre-firma", () => {
    expect(planFirma("cash")).toBe("cash");
    expect(planFirma("rental")).toBe("rental");
    expect(planFirma("renting")).toBe("renting");
    expect(planFirma("financing")).toBeNull();
    expect(planFirma(null)).toBeNull();
  });
});

describe("estadoInicialFirma", () => {
  it("rellena nombre y DNI del cliente y el comercial de la sesión", () => {
    const e = estado();
    expect(e.cliente).toEqual({ nombre: "Ana Pérez", documento: "12345678Z", dibujo: null, rehacer: false });
    expect(e.comercial.nombre).toBe("Luis Comercial");
    // Como el modal de firma: tratamiento de datos marcado, lo opcional no.
    expect(e.consentimientos).toEqual({ datos: true, comerciales: false, perfilado: false });
  });
  it("con firma guardada toma su nombre y documento", () => {
    const e = estadoInicialFirma({
      guardadas: [{ ...guardadaCliente, nombre: "Otro", documento: "X1234567L" }],
      nombreCliente: "Ana",
      documentoCliente: null,
      nombreComercial: "Luis",
      preferencia: null,
    });
    expect(e.cliente.nombre).toBe("Otro");
    expect(e.cliente.documento).toBe("X1234567L");
  });
});

describe("validarFirma", () => {
  it("sin dibujos pide las dos firmas", () => {
    const err = validarFirma(estado(), [], ctxContado).map((x) => x.campo);
    expect(err).toEqual(["cliente_dibujo", "comercial_dibujo"]);
  });
  it("con todo dibujado al contado no falta nada", () => {
    expect(validarFirma(dibujado(estado()), [], ctxContado)).toEqual([]);
  });
  it("alquiler sin dirección ni IBAN: los mismos blockers que el modal de firma", () => {
    const err = validarFirma(dibujado(estado()), [], ctxAlquilerSinNada).map((x) => x.campo);
    expect(err).toEqual(["direccion", "iban"]);
  });
  it("alquiler con IBAN ES00 no bloquea (como el clásico)", () => {
    const ctx = { ...ctxAlquilerSinNada, direccion: ctxContado.direccion, banco: { is_validated: false } };
    expect(validarFirma(dibujado(estado()), [], ctx)).toEqual([]);
  });
  it("el cliente necesita nombre y DNI/CIF para firmar (como SignatureBlock)", () => {
    const e = dibujado(estado());
    const sinDoc = { ...e, cliente: { ...e.cliente, nombre: " ", documento: "" } };
    expect(validarFirma(sinDoc, [], ctxContado).map((x) => x.campo)).toEqual(["cliente_nombre", "cliente_documento"]);
  });
  it("una firma ya guardada no se pide otra vez", () => {
    const e = estado();
    const conComercial = { ...e, comercial: { ...e.comercial, dibujo: "data:R" } };
    expect(validarFirma(conComercial, [guardadaCliente], ctxContado)).toEqual([]);
  });
  it("volver a firmar una guardada exige dibujarla", () => {
    const e = estado();
    const rehacer = { ...e, cliente: { ...e.cliente, rehacer: true }, comercial: { ...e.comercial, dibujo: "data:R" } };
    expect(validarFirma(rehacer, [guardadaCliente], ctxContado).map((x) => x.campo)).toEqual(["cliente_dibujo"]);
  });
  it("una firma guardada sin imagen no cuenta (firmasQueFaltan tampoco la cuenta)", () => {
    const sinImagen = { ...guardadaCliente, imagen: null };
    const e = estado();
    const err = validarFirma({ ...e, comercial: { ...e.comercial, dibujo: "data:R" } }, [sinImagen], ctxContado);
    expect(err.map((x) => x.campo)).toEqual(["cliente_dibujo"]);
  });
  it("franja «Otra» sin texto y sin consentimiento de datos bloquean", () => {
    const e = dibujado(estado());
    const mal = {
      ...e,
      preferencia: { ...e.preferencia, franja: "custom" as const },
      consentimientos: { ...e.consentimientos, datos: false },
    };
    expect(validarFirma(mal, [], ctxContado).map((x) => x.campo)).toEqual(["preferencia_notas", "consentimiento_datos"]);
  });
});

describe("queFaltaPaso4", () => {
  it("con cuotas enseña dirección e IBAN; al contado no", () => {
    const claves = (ctx: ContextoPreFirma) => queFaltaPaso4(estado(), [], ctx).map((i) => i.clave);
    expect(claves(ctxAlquilerSinNada)).toEqual(["direccion", "iban", "firma_cliente", "firma_comercial", "rgpd"]);
    expect(claves(ctxContado)).toEqual(["firma_cliente", "firma_comercial", "rgpd"]);
  });
  it("marca hecho lo que ya está", () => {
    const items = queFaltaPaso4(dibujado(estado()), [], ctxContado);
    expect(items.every((i) => i.hecho)).toBe(true);
  });
});

describe("entradaPreferencia", () => {
  it("vacía no se guarda (en lo clásico es opcional)", () => {
    expect(entradaPreferencia({ franja: null, dias: [], notas: "  ", fechas: [] })).toBeNull();
  });
  it("mismo objeto que manda InstallPreference", () => {
    expect(entradaPreferencia({ franja: "morning", dias: [5, 1], notas: " tras las 10 ", fechas: [] })).toEqual({
      slot: "morning",
      notes: "tras las 10",
      days_of_week: [1, 5],
      dates: null,
    });
  });
  it("conserva las fechas concretas que ya tuviera el contrato", () => {
    expect(entradaPreferencia({ franja: null, dias: [], notas: "", fechas: ["2026-12-10"] })?.dates).toEqual(["2026-12-10"]);
  });
  it("texto del resumen", () => {
    expect(textoPreferencia({ franja: "afternoon", dias: [3, 1], notas: "", fechas: [] })).toBe("Tarde (16–20 h) · Lunes, Miércoles");
    expect(textoPreferencia({ franja: null, dias: [], notas: "", fechas: [] })).toBe("Sin preferencia");
  });
});

describe("firmasAGuardar", () => {
  it("empresa y después cliente, con el DNI solo en la del cliente", () => {
    const f = firmasAGuardar(dibujado(estado()), [], "k1");
    expect(f.map((x) => [x.signer_role, x.signer_tax_id])).toEqual([
      ["representative", null],
      ["customer", "12345678Z"],
    ]);
    expect(f.every((x) => x.contract_id === "k1")).toBe(true);
  });
  it("no reenvía una firma guardada que no se rehace", () => {
    const f = firmasAGuardar(dibujado(estado()), [guardadaCliente], "k1");
    expect(f.map((x) => x.signer_role)).toEqual(["representative"]);
  });
});

describe("consentimientosAFirmar", () => {
  it("los tres del modal de firma, tratamiento siempre concedido", () => {
    expect(consentimientosAFirmar({ datos: true, comerciales: true, perfilado: false })).toEqual([
      { kind: "data_processing", granted: true },
      { kind: "commercial", granted: true },
      { kind: "profiling", granted: false },
    ]);
  });
});

describe("faseFirma", () => {
  it("sin propuesta o sin líneas no hay nada que firmar", () => {
    expect(faseFirma({ propuesta: null, contrato: null })).toBe("sin_propuesta");
    expect(faseFirma({ propuesta: { status: "draft", lineas: 0 }, contrato: null })).toBe("sin_propuesta");
  });
  it("pending_approval espera; draft, sent, active y accepted se firman", () => {
    expect(faseFirma({ propuesta: { status: "pending_approval", lineas: 1 }, contrato: null })).toBe("esperando_aprobacion");
    for (const s of ["draft", "active", "sent", "accepted"]) {
      expect(faseFirma({ propuesta: { status: s, lineas: 1 }, contrato: null })).toBe("por_firmar");
    }
    expect(faseFirma({ propuesta: { status: "rejected", lineas: 1 }, contrato: null })).toBe("sin_propuesta");
  });
  it("con contrato: lo dicen su firma y su estado (los de markContractSigned)", () => {
    const prop = { status: "accepted", lineas: 1 };
    expect(faseFirma({ propuesta: prop, contrato: { status: "pending_signature", signed_at: null } })).toBe("por_firmar");
    expect(faseFirma({ propuesta: prop, contrato: { status: "pending_data", signed_at: null } })).toBe("por_firmar");
    expect(faseFirma({ propuesta: prop, contrato: { status: "pending_data", signed_at: "2026-12-01" } })).toBe("firmado");
    expect(faseFirma({ propuesta: prop, contrato: { status: "signed", signed_at: "2026-12-01" } })).toBe("firmado");
    expect(faseFirma({ propuesta: prop, contrato: { status: "cancelled", signed_at: null } })).toBe("no_firmable");
  });
});
