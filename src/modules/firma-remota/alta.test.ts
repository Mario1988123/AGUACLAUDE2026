import { describe, expect, it } from "vitest";
import type { DedupeMatch } from "@/shared/lib/dedupe/tipos";
import {
  cambiosLeadAlConfirmar,
  clasificarDuplicados,
  estadoAlta,
  grupoDeEstado,
  lanzaEfectosAlConfirmar,
  lanzaEfectosAlFirmar,
  leerDatosAlta,
  mezclarAvisos,
  planAltaPermitido,
  puedeConfirmarAlta,
  puedeConfirmarEstado,
  puedeEnviarAlta,
  puedeFirmarAlta,
  puedeGuardarDatos,
  puedeRechazarEstado,
  sinAvisosDeDatos,
  tipoDeSobre,
  validarDatosAlta,
  type SobreAltaEstado,
} from "./alta";
import { estadoEfectivo, estaPendiente } from "./nucleo";

const AHORA = new Date("2026-12-05T12:00:00Z");
const MANANA = "2026-12-06T12:00:00Z";
const AYER = "2026-12-04T12:00:00Z";

function m(p: Partial<DedupeMatch>): DedupeMatch {
  return {
    field: "tax_id",
    entity: "customer",
    party_kind: "individual",
    id: "c-1",
    display_name: "Ana Pérez",
    assigned_user_id: "com-1",
    assigned_user_name: "Comercial Uno",
    visible: true,
    ...p,
  };
}

const ctx = (extra?: Partial<Parameters<typeof clasificarDuplicados>[1]>) => ({
  emailVerificado: "ana@correo.es",
  emailsClientes: new Map<string, string | null>(),
  partyKind: "individual" as const,
  comercialId: "com-1",
  ...extra,
});

describe("duplicados del alta a distancia (§5.5 + regla del proyecto)", () => {
  it("sin coincidencias: cliente nuevo y sin avisos", () => {
    expect(clasificarDuplicados([], ctx())).toEqual({ usarClienteId: null, avisos: [] });
  });

  it("DNI de un cliente con el MISMO correo verificado: se usa su ficha", () => {
    const r = clasificarDuplicados(
      [m({ id: "c-9" })],
      ctx({ emailsClientes: new Map([["c-9", "ANA@correo.es"]]) }),
    );
    expect(r.usarClienteId).toBe("c-9");
    expect(r.avisos.map((a) => a.tipo)).toEqual(["ficha_existente"]);
  });

  it("DNI de un cliente con OTRO correo: NO bloquea, cliente nuevo y aviso importante", () => {
    const r = clasificarDuplicados([m({ id: "c-9" })], ctx({ emailsClientes: new Map([["c-9", "otra@correo.es"]]) }));
    expect(r.usarClienteId).toBeNull();
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatchObject({ tipo: "duplicado_dni_cliente", importante: true });
  });

  it("DNI de un lead de OTRO comercial: se deja firmar y decide la oficina (P8)", () => {
    const r = clasificarDuplicados(
      [m({ entity: "lead", id: "l-2", assigned_user_id: "com-2", assigned_user_name: "Comercial Dos" })],
      ctx(),
    );
    expect(r.usarClienteId).toBeNull();
    expect(r.avisos[0]).toMatchObject({ tipo: "duplicado_dni_lead_otro", importante: true });
    expect(r.avisos[0]!.texto).toContain("Comercial Dos");
  });

  it("DNI de un lead PROPIO: aviso informativo", () => {
    const r = clasificarDuplicados([m({ entity: "lead", id: "l-3", assigned_user_id: "com-1" })], ctx());
    expect(r.avisos[0]).toMatchObject({ tipo: "duplicado_dni_lead_propio", importante: false });
  });

  it("solo correo/teléfono con OTRO tipo de titular: aviso NO importante (persona ↔ empresa)", () => {
    const r = clasificarDuplicados([m({ field: "email", entity: "customer", party_kind: "company", id: "c-5" })], ctx());
    expect(r.usarClienteId).toBeNull();
    expect(r.avisos[0]).toMatchObject({ tipo: "duplicado_contacto", importante: false });
  });

  it("solo teléfono con el MISMO tipo de titular: aviso importante, pero nunca bloquea", () => {
    const r = clasificarDuplicados([m({ field: "phone", entity: "lead", id: "l-7" })], ctx());
    expect(r.usarClienteId).toBeNull();
    expect(r.avisos[0]).toMatchObject({ tipo: "duplicado_contacto", importante: true });
  });

  it("la misma ficha que coincide en DNI y correo sale una sola vez", () => {
    const r = clasificarDuplicados(
      [m({ id: "c-9" }), m({ id: "c-9", field: "email" })],
      ctx({ emailsClientes: new Map([["c-9", "otra@correo.es"]]) }),
    );
    expect(r.avisos).toHaveLength(1);
  });

  it("mezclar y recalcular avisos no repite ni arrastra duplicados viejos", () => {
    const a = clasificarDuplicados([m({ field: "phone", entity: "lead", id: "l-7" })], ctx()).avisos;
    const conUbicacion = mezclarAvisos([{ tipo: "ubicacion", texto: "x", importante: true }], a);
    expect(mezclarAvisos(conUbicacion, a)).toHaveLength(2);
    expect(sinAvisosDeDatos(conUbicacion).map((x) => x.tipo)).toEqual(["ubicacion"]);
  });
});

describe("«Tus datos»", () => {
  const base = {
    party_kind: "individual",
    first_name: "Ana",
    last_name: "Pérez López",
    tax_id: "00000000t",
    phone: "612 345 678",
    direccion: { street_type: "calle", street: "Mayor", street_number: "3", postal_code: "28001", city: "Madrid", province: "Madrid" },
    iban: "ES91 2100 0418 4502 0005 1332",
    titular_iban: "Ana Pérez López",
  };

  it("particular con domiciliación: válido y normalizado", () => {
    const r = validarDatosAlta(leerDatosAlta(base), { formaPago: "direct_debit" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.datos.tax_id).toBe("00000000T");
      expect(r.datos.phone_normalizado).toBe("+34612345678");
      expect(r.datos.iban_normalizado).toBe("ES9121000418450200051332");
    }
  });

  it("domiciliación sin IBAN o con IBAN malo: no deja seguir", () => {
    const sin = validarDatosAlta(leerDatosAlta({ ...base, iban: "" }), { formaPago: "direct_debit" });
    expect(sin.ok).toBe(false);
    const malo = validarDatosAlta(leerDatosAlta({ ...base, iban: "ES0000000000000000000000" }), { formaPago: "direct_debit" });
    expect(malo.ok).toBe(false);
  });

  it("transferencia: el IBAN es opcional", () => {
    expect(validarDatosAlta(leerDatosAlta({ ...base, iban: "", titular_iban: "" }), { formaPago: "transfer" }).ok).toBe(true);
  });

  it("DNI con letra mala: dice la letra buena", () => {
    const r = validarDatosAlta(leerDatosAlta({ ...base, tax_id: "00000000A" }), { formaPago: "transfer" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores.find((e) => e.campo === "tax_id")?.texto).toContain("T");
  });

  it("empresa: pide quién firma, su DNI, cargo y la declaración de poder", () => {
    const r = validarDatosAlta(leerDatosAlta({ ...base, party_kind: "company", legal_name: "Aguas SL", tax_id: "B12345678" }), {
      formaPago: "transfer",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errores.map((e) => e.campo)).toEqual(
        expect.arrayContaining(["firmante_nombre", "firmante_dni", "firmante_cargo", "poder_suficiente"]),
      );
    }
    const ok = validarDatosAlta(
      leerDatosAlta({
        ...base,
        party_kind: "company",
        legal_name: "Aguas SL",
        tax_id: "B12345678",
        firmante_nombre: "Ana Pérez",
        firmante_dni: "00000000T",
        firmante_cargo: "Administradora",
        poder_suficiente: true,
      }),
      { formaPago: "transfer" },
    );
    expect(ok.ok).toBe(true);
  });
});

describe("estados del sobre de alta: enviado → firmado → confirmado / rechazado", () => {
  const s = (p: Partial<SobreAltaEstado>): SobreAltaEstado => ({
    estado: "enviado",
    signed_at: null,
    cancelled_at: null,
    expires_at: MANANA,
    ...p,
  });

  it("recorrido completo", () => {
    expect(estadoAlta(s({ estado: "borrador" }), AHORA)).toBe("borrador");
    expect(estadoAlta(s({}), AHORA)).toBe("enviado");
    expect(estadoAlta(s({ estado: "verificado" }), AHORA)).toBe("verificado");
    expect(estadoAlta(s({ estado: "datos_completos" }), AHORA)).toBe("datos_completos");
    expect(estadoAlta(s({ estado: "firmado", signed_at: AYER }), AHORA)).toBe("firmado");
    expect(estadoAlta(s({ estado: "confirmado", signed_at: AYER, confirmado_at: AHORA.toISOString() }), AHORA)).toBe("confirmado");
    expect(estadoAlta(s({ estado: "rechazado", signed_at: AYER, rechazado_at: AHORA.toISOString() }), AHORA)).toBe("rechazado");
  });

  it("caduca y se anula solo antes de firmar", () => {
    expect(estadoAlta(s({ expires_at: AYER }), AHORA)).toBe("caducado");
    expect(estadoAlta(s({ cancelled_at: AYER }), AHORA)).toBe("anulado");
    expect(estadoAlta(s({ signed_at: AYER, expires_at: AYER }), AHORA)).toBe("firmado");
  });

  it("qué se puede hacer en cada estado", () => {
    expect(puedeGuardarDatos("verificado")).toBe(true);
    expect(puedeGuardarDatos("datos_completos")).toBe(true);
    expect(puedeGuardarDatos("firmado")).toBe(false);
    expect(puedeFirmarAlta("verificado")).toBe(false);
    expect(puedeFirmarAlta("datos_completos")).toBe(true);
    expect(puedeConfirmarEstado("firmado")).toBe(true);
    expect(puedeConfirmarEstado("datos_completos")).toBe(false);
    expect(puedeConfirmarEstado("confirmado")).toBe(false);
    expect(puedeRechazarEstado("rechazado")).toBe(false);
  });

  it("grupos de «Mis envíos»", () => {
    expect(grupoDeEstado("borrador")).toBe("pendientes");
    expect(grupoDeEstado("datos_completos")).toBe("pendientes");
    expect(grupoDeEstado("firmado")).toBe("firmados");
    expect(grupoDeEstado("confirmado")).toBe("firmados");
    expect(grupoDeEstado("rechazado")).toBe("cerrados");
    expect(grupoDeEstado("caducado")).toBe("cerrados");
  });

  it("el núcleo de la firma trata «datos rellenados» como pendiente y el borrador como no enviado", () => {
    const base = { signed_at: null, cancelled_at: null, expires_at: MANANA };
    expect(estadoEfectivo({ ...base, estado: "datos_completos" }, AHORA)).toBe("datos_completos");
    expect(estaPendiente("datos_completos")).toBe(true);
    expect(estadoEfectivo({ ...base, estado: "borrador" }, AHORA)).toBe("borrador");
    expect(estaPendiente("borrador")).toBe(false);
  });
});

describe("efectos, roles, modalidad y lead mínimo", () => {
  it("en el ALTA los efectos van al confirmar, no al firmar (P2); en la firma de un contrato, al firmar", () => {
    expect(lanzaEfectosAlFirmar("alta")).toBe(false);
    expect(lanzaEfectosAlConfirmar("alta")).toBe(true);
    expect(lanzaEfectosAlFirmar("contrato")).toBe(true);
    expect(lanzaEfectosAlConfirmar("contrato")).toBe(false);
    expect(tipoDeSobre(null)).toBe("contrato");
    expect(tipoDeSobre("alta")).toBe("alta");
  });

  it("confirman admin y director; el comercial envía pero NO confirma (P8)", () => {
    const comercial = { roles: ["sales_rep"], is_superadmin: false };
    expect(puedeEnviarAlta(comercial)).toBe(true);
    expect(puedeConfirmarAlta(comercial)).toBe(false);
    expect(puedeConfirmarAlta({ roles: ["company_admin"], is_superadmin: false })).toBe(true);
    expect(puedeConfirmarAlta({ roles: ["commercial_director"], is_superadmin: false })).toBe(true);
    expect(puedeEnviarAlta({ roles: ["installer"], is_superadmin: false })).toBe(false);
  });

  it("solo alquiler (renting por la financiera, P4/P5)", () => {
    expect(planAltaPermitido("rental").ok).toBe(true);
    expect(planAltaPermitido("renting").ok).toBe(false);
    expect(planAltaPermitido("cash").ok).toBe(false);
  });

  it("al confirmar, el lead mínimo se cierra como convertido y DESAPARECE de las listas (P1)", () => {
    const c = cambiosLeadAlConfirmar("cli-1", AHORA);
    expect(c).toEqual({
      status: "converted",
      converted_at: AHORA.toISOString(),
      converted_to_customer_id: "cli-1",
      deleted_at: AHORA.toISOString(),
    });
  });
});
