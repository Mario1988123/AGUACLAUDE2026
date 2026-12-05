import { describe, expect, it } from "vitest";
import {
  compararHuella,
  normalizarCodigoSobre,
  normalizarHuella,
  vistaVerificacion,
  type FilaSobreVerificable,
} from "./verificacion";
import { generarCodigoSobre } from "./nucleo";

const H1 = "a".repeat(64);
const H0 = "b".repeat(64);

const FILA: FilaSobreVerificable = {
  id: "11111111-1111-1111-1111-111111111111",
  codigo: "FR-2026-ABC234",
  signed_at: "2026-12-05T10:00:00.000Z",
  estado: "firmado",
  documento_final_sha256: H1,
  documento_presentado_sha256: H0,
};

describe("normalizarCodigoSobre", () => {
  it("acepta el código en minúsculas, con espacios o codificado en la URL", () => {
    expect(normalizarCodigoSobre(" fr-2026-abc234 ")).toBe("FR-2026-ABC234");
    expect(normalizarCodigoSobre("FR-2026-ABC234%20")).toBe("FR-2026-ABC234");
  });
  it("los códigos que genera el sistema son válidos", () => {
    for (let i = 0; i < 50; i++) {
      const c = generarCodigoSobre();
      expect(normalizarCodigoSobre(c)).toBe(c);
    }
  });
  it("rechaza lo que no tiene forma de código (y letras confundibles)", () => {
    for (const malo of ["", "FR-2026", "FR-26-ABC234", "FR-2026-ABC23O", "FR-2026-ABC2341", "%E0%A4%A", null, 5]) {
      expect(normalizarCodigoSobre(malo)).toBeNull();
    }
  });
});

describe("verificación por huella", () => {
  it("normaliza mayúsculas, espacios y dos puntos", () => {
    expect(normalizarHuella(` ${"AB:".repeat(32)} `)).toBe("ab".repeat(32));
    expect(normalizarHuella("abc")).toBeNull();
    expect(normalizarHuella("g".repeat(64))).toBeNull();
  });

  it("dice si coincide con el documento firmado, con el presentado o con ninguno", () => {
    const esperadas = { final: H1, presentado: H0 };
    expect(compararHuella(H1.toUpperCase(), esperadas)).toBe("final");
    expect(compararHuella(H0, esperadas)).toBe("presentado");
    expect(compararHuella("c".repeat(64), esperadas)).toBeNull();
    expect(compararHuella("no es huella", esperadas)).toBeNull();
    expect(compararHuella(H1, { final: null, presentado: null })).toBeNull();
  });
});

describe("vistaVerificacion", () => {
  it("solo saca código, fecha, huellas y estado del sello (nunca datos personales)", () => {
    const filaConDatos = {
      ...FILA,
      signer_email: "cliente@correo.es",
      signer_name: "Ana Pérez",
      signer_ip: "1.2.3.4",
      geo_lat: 40.4,
      firmante: { nombre: "Ana Pérez", documento: "12345678Z" },
      company_id: "empresa",
      contract_id: "contrato",
    } as FilaSobreVerificable;
    const v = vistaVerificacion(filaConDatos, {
      estado: "sellado",
      tsa: "FreeTSA",
      numeroSerie: "b133d61",
      selladoAt: "2026-12-05T10:00:05.000Z",
    });
    expect(v).not.toBeNull();
    expect(Object.keys(v!).sort()).toEqual(["codigo", "firmadoAt", "huellaFinal", "huellaPresentado", "sello"]);
    const json = JSON.stringify(v);
    for (const secreto of ["cliente@correo.es", "Ana", "1.2.3.4", "40.4", "12345678Z", "empresa", "contrato", FILA.id]) {
      expect(json).not.toContain(secreto);
    }
    expect(v!.sello).toEqual({
      estado: "sellado",
      tsa: "FreeTSA",
      numeroSerie: "b133d61",
      selladoAt: "2026-12-05T10:00:05.000Z",
    });
  });

  it("sin sello o con el sello pendiente no enseña datos del sello", () => {
    expect(vistaVerificacion(FILA, null)!.sello).toEqual({ estado: "sin_sello" });
    expect(vistaVerificacion(FILA, { estado: "pendiente", tsa: "x", numeroSerie: null, selladoAt: null })!.sello).toEqual({
      estado: "pendiente",
    });
  });

  it("un sobre sin firmar o sin documento final no se puede verificar", () => {
    expect(vistaVerificacion({ ...FILA, signed_at: null }, null)).toBeNull();
    expect(vistaVerificacion({ ...FILA, documento_final_sha256: null }, null)).toBeNull();
  });
});
