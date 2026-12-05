import { describe, expect, it } from "vitest";
import {
  afectaALoFirmado,
  cambiaTitular,
  cambiosLeadAlRechazar,
  decidirCorreccion,
  motivoVolverAFirmar,
  camposCorregidos,
  esCondicionesPrueba,
  estadoAlta,
  grupoDeEstado,
  leerCondicionesPrueba,
  leerDatosAlta,
  modalidadDeCondiciones,
  puedeConfirmarEstado,
  puedeGestionarEnvio,
  puedeTocarAltaFirmada,
  textoCorreccion,
  validarDatosAlta,
  type DatosCorregibles,
} from "./alta";
import { CAMBIOS_DESBLOQUEAR, leadEstaBloqueado, puedeGestionarLeadBloqueado } from "@/modules/leads/bloqueo";

/**
 * Respuestas de Mario del 2026-12-05 (segunda tanda): prueba gratuita a
 * distancia, corregir/anular un alta firmada antes de decidir y lead
 * bloqueado tras un rechazo. Lógica pura.
 */

const AHORA = new Date("2026-12-05T12:00:00Z");

const COND_PRUEBA = {
  plan: "free_trial",
  lineas: [{ product_id: "p-1", nombre: "Ósmosis Basic", cantidad: 1 }],
  duracion_dias: 10,
  condiciones_texto: "CONDICIONES…",
  disponibilidad: null,
  notas: null,
  nombre_previsto: "Ana",
  telefono_previsto: null,
  party_kind_previsto: "individual",
};

describe("prueba gratuita a distancia: condiciones", () => {
  it("distingue la prueba del alquiler", () => {
    expect(esCondicionesPrueba(COND_PRUEBA)).toBe(true);
    expect(modalidadDeCondiciones(COND_PRUEBA)).toBe("prueba");
    expect(esCondicionesPrueba({ proposal_id: "x", forma_pago: "transfer" })).toBe(false);
    expect(modalidadDeCondiciones(null)).toBe("alquiler");
  });

  it("lee las condiciones y descarta las rotas (sin equipos o sin días)", () => {
    expect(leerCondicionesPrueba(COND_PRUEBA)?.lineas).toHaveLength(1);
    expect(leerCondicionesPrueba({ ...COND_PRUEBA, lineas: [] })).toBeNull();
    expect(leerCondicionesPrueba({ ...COND_PRUEBA, duracion_dias: 0 })).toBeNull();
    expect(leerCondicionesPrueba({ ...COND_PRUEBA, plan: "rental" })).toBeNull();
  });

  it("«Tus datos» de una prueba no pide ni guarda IBAN", () => {
    const d = leerDatosAlta({
      party_kind: "individual",
      first_name: "Ana",
      last_name: "Pérez Gil",
      tax_id: "12345678Z",
      phone: "612345678",
      direccion: { street: "Mayor", postal_code: "28001", city: "Madrid", province: "Madrid" },
      iban: "ES00 basura",
      titular_iban: "Otro",
    });
    const v = validarDatosAlta(d, { formaPago: null });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.datos.iban_normalizado).toBe("");
      expect(v.datos.iban).toBe("");
    }
  });
});

describe("alta firmada: corregir o anular antes de decidir", () => {
  const comercial = { roles: ["sales_rep"], is_superadmin: false, user_id: "com-1" };
  const otro = { roles: ["sales_rep"], is_superadmin: false, user_id: "com-2" };
  const director = { roles: ["commercial_director"], is_superadmin: false, user_id: "dir-1" };
  const tecnico = { roles: ["installer"], is_superadmin: false, user_id: "com-1" };

  it("solo el comercial del envío, admin o director", () => {
    expect(puedeGestionarEnvio(comercial, "com-1")).toBe(true);
    expect(puedeGestionarEnvio(otro, "com-1")).toBe(false);
    expect(puedeGestionarEnvio(director, "com-1")).toBe(true);
    expect(puedeGestionarEnvio({ roles: ["company_admin"], is_superadmin: false, user_id: "a" }, "com-1")).toBe(true);
    // Mismo id pero sin rol de envío: no.
    expect(puedeGestionarEnvio(tecnico, "com-1")).toBe(false);
    expect(puedeGestionarEnvio(comercial, null)).toBe(false);
  });

  it("solo mientras está firmada y sin decidir", () => {
    const base = { signed_at: "2026-12-05T09:00:00Z", cancelled_at: null, expires_at: "2026-12-11T00:00:00Z", estado: "firmado" };
    expect(puedeTocarAltaFirmada(estadoAlta(base, AHORA))).toBe(true);
    expect(puedeTocarAltaFirmada(estadoAlta({ ...base, confirmado_at: "x", estado: "confirmado" }, AHORA))).toBe(false);
    expect(puedeTocarAltaFirmada(estadoAlta({ ...base, rechazado_at: "x", estado: "rechazado" }, AHORA))).toBe(false);
    expect(puedeTocarAltaFirmada(estadoAlta({ ...base, signed_at: null, estado: "datos_completos" }, AHORA))).toBe(false);
  });

  it("anulada tras firmar: estado «anulado», ya no se confirma y va a cerrados", () => {
    const e = estadoAlta(
      { signed_at: "2026-12-05T09:00:00Z", cancelled_at: "2026-12-05T10:00:00Z", expires_at: "2026-12-11T00:00:00Z", estado: "anulado" },
      AHORA,
    );
    expect(e).toBe("anulado");
    expect(puedeConfirmarEstado(e)).toBe(false);
    expect(grupoDeEstado(e)).toBe("cerrados");
  });

  const ANTES: DatosCorregibles = {
    party_kind: "individual",
    first_name: "Ana",
    last_name: "Pérez",
    legal_name: "",
    tax_id: "12345678Z",
    phone: "612345678",
    iban: "",
    direccion: {
      street_type: "calle",
      street: "Mayor",
      street_number: "1",
      floor: "",
      door: "",
      postal_code: "28001",
      city: "Madrid",
      province: "Madrid",
    },
  };

  it("teléfono y dirección son datos: no obligan a volver a firmar", () => {
    const campos = camposCorregidos(ANTES, { ...ANTES, phone: "+34 698 765 432", direccion: { ...ANTES.direccion, street_number: "3" } });
    expect(campos).toEqual(["phone", "direccion"]);
    expect(afectaALoFirmado(campos)).toEqual([]);
    expect(textoCorreccion(campos, "Luis")).toContain("Teléfono, Dirección de instalación");
  });

  it("titular, documento o IBAN aparecen en lo firmado (informativo)", () => {
    expect(afectaALoFirmado(camposCorregidos(ANTES, { ...ANTES, tax_id: "87654321X" }))).toEqual(["tax_id"]);
    expect(afectaALoFirmado(camposCorregidos(ANTES, { ...ANTES, iban: "ES9121000418450200051332" }))).toEqual(["iban"]);
    expect(afectaALoFirmado(camposCorregidos(ANTES, { ...ANTES, party_kind: "company" }))).toContain("party_kind");
  });

  it("sin cambios reales (mayúsculas, espacios, prefijo) no detecta nada", () => {
    expect(camposCorregidos(ANTES, { ...ANTES, first_name: " ana ", phone: "+34612345678" })).toEqual([]);
  });
});

describe("lead bloqueado tras un rechazo", () => {
  it("rechazar deja el lead bloqueado con motivo y quién", () => {
    const c = cambiosLeadAlRechazar("adm-1", "DNI de otra persona", AHORA);
    expect(c).toEqual({
      bloqueado_at: AHORA.toISOString(),
      bloqueado_motivo: "Alta a distancia rechazada: DNI de otra persona",
      bloqueado_por: "adm-1",
    });
    expect(leadEstaBloqueado(c as { bloqueado_at: string })).toBe(true);
  });

  it("desbloquear lo deja disponible", () => {
    expect(leadEstaBloqueado(CAMBIOS_DESBLOQUEAR)).toBe(false);
  });

  it("solo admin y director lo desbloquean o lo borran", () => {
    expect(puedeGestionarLeadBloqueado({ roles: ["company_admin"], is_superadmin: false })).toBe(true);
    expect(puedeGestionarLeadBloqueado({ roles: ["commercial_director"], is_superadmin: false })).toBe(true);
    expect(puedeGestionarLeadBloqueado({ roles: ["sales_rep"], is_superadmin: false })).toBe(false);
    expect(puedeGestionarLeadBloqueado({ roles: [], is_superadmin: true })).toBe(true);
  });
});

describe("corregir un alta firmada: ¿vuelve a firmar? (Mario 2026-12-05)", () => {
  const SIN = { elegidoVolverAFirmar: false, mandatoFirmado: false };
  const ANTES: DatosCorregibles = {
    party_kind: "individual",
    first_name: "Ana",
    last_name: "Pérez",
    legal_name: "",
    tax_id: "12345678Z",
    phone: "612345678",
    iban: "",
    direccion: {
      street_type: "calle",
      street: "Mayor",
      street_number: "1",
      floor: "",
      door: "",
      postal_code: "28001",
      city: "Madrid",
      province: "Madrid",
    },
  };

  it("fallos sin importancia (teléfono, dirección, DNI) se corrigen sin volver a firmar", () => {
    const campos = camposCorregidos(ANTES, {
      ...ANTES,
      phone: "698765432",
      tax_id: "87654321X",
      direccion: { ...ANTES.direccion, street_number: "3" },
    });
    expect(campos).toEqual(["tax_id", "phone", "direccion"]);
    expect(decidirCorreccion(campos, SIN)).toEqual({ ok: true, volverAFirmar: false, obligatorios: [] });
  });

  it("quien corrige puede elegir que vuelva a firmar aunque no sea obligatorio", () => {
    const campos = camposCorregidos(ANTES, { ...ANTES, tax_id: "87654321X" });
    expect(decidirCorreccion(campos, { ...SIN, elegidoVolverAFirmar: true })).toEqual({
      ok: true,
      volverAFirmar: true,
      obligatorios: [],
    });
  });

  it("si cambia el titular (nombre, apellidos, razón social o tipo) es obligatorio, sin opción", () => {
    for (const cambio of [
      { first_name: "María" },
      { last_name: "Otro Apellido" },
      { legal_name: "Otra Empresa SL" },
      { party_kind: "company" as const },
    ]) {
      const campos = camposCorregidos(ANTES, { ...ANTES, ...cambio });
      expect(cambiaTitular(campos).length).toBeGreaterThan(0);
      const r = decidirCorreccion(campos, SIN);
      expect(r.ok && r.volverAFirmar).toBe(true);
      expect(r.ok && r.obligatorios.length).toBeGreaterThan(0);
    }
    expect(motivoVolverAFirmar(["first_name"])).toContain("titular");
  });

  it("el IBAN se cambia sin volver a firmar si no hay mandato SEPA firmado", () => {
    const campos = camposCorregidos(ANTES, { ...ANTES, iban: "ES9121000418450200051332" });
    expect(decidirCorreccion(campos, SIN)).toEqual({ ok: true, volverAFirmar: false, obligatorios: [] });
  });

  it("con el mandato SEPA ya firmado, cambiar el IBAN obliga a volver a firmar", () => {
    const campos = camposCorregidos(ANTES, { ...ANTES, iban: "ES9121000418450200051332" });
    const r = decidirCorreccion(campos, { ...SIN, mandatoFirmado: true });
    expect(r).toEqual({ ok: true, volverAFirmar: true, obligatorios: ["iban"] });
    expect(motivoVolverAFirmar(["iban"])).toContain("mandato SEPA");
  });

  it("en la prueba gratuita no se corrige IBAN y sin cambios no hay nada que hacer", () => {
    const campos = camposCorregidos(ANTES, { ...ANTES, iban: "ES9121000418450200051332" });
    expect(decidirCorreccion(campos, { ...SIN, esPrueba: true }).ok).toBe(false);
    expect(decidirCorreccion([], SIN)).toEqual({ ok: false, error: "No has cambiado ningún dato." });
  });

  it("el aviso a la oficina dice que no ha vuelto a firmar", () => {
    expect(textoCorreccion(["tax_id"], "Luis")).toContain("sin volver a firmar");
  });
});
