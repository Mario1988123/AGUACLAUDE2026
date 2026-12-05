import { describe, expect, it } from "vitest";
import {
  OTP_MAX_INTENTOS,
  describirDispositivo,
  enmascararCorreo,
  estadoEfectivo,
  evaluarIntentoOtp,
  fechaCaducidad,
  firmaPngValida,
  firmaRemotaPermitida,
  generarCodigoOtp,
  generarCodigoSobre,
  generarToken,
  hashCodigoOtp,
  hashEvento,
  hashToken,
  jsonCanonico,
  normalizarCodigo,
  normalizarGeo,
  puedeEnviarOtp,
  validarAceptacionPrueba,
  recordatorioQueToca,
  sha256Hex,
  tokenConFormato,
  verificarCadena,
  type EventoFirmaGuardado,
  type EventoFirmaHasheable,
} from "./nucleo";

const AHORA = new Date("2026-12-05T10:00:00.000Z");

describe("sha256Hex (huella del PDF)", () => {
  it("coincide con el vector conocido de SHA-256", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("da lo mismo con bytes que con texto y cambia con un solo byte", () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 contrato");
    expect(sha256Hex(bytes)).toBe(sha256Hex("%PDF-1.7 contrato"));
    const otro = new Uint8Array(bytes);
    otro[otro.length - 1] = 0x21;
    expect(sha256Hex(otro)).not.toBe(sha256Hex(bytes));
  });
});

describe("jsonCanonico", () => {
  it("ordena claves, omite undefined y no depende del orden de inserción", () => {
    expect(jsonCanonico({ b: 1, a: { d: [1, "x"], c: null }, z: undefined })).toBe(
      '{"a":{"c":null,"d":[1,"x"]},"b":1}',
    );
    expect(jsonCanonico({ x: 1, y: 2 })).toBe(jsonCanonico({ y: 2, x: 1 }));
  });
});

function evento(tipo: string, segundos: number, datos: Record<string, unknown> = {}): EventoFirmaHasheable {
  return {
    sobre_id: "11111111-1111-1111-1111-111111111111",
    tipo,
    ocurrido_at: new Date(AHORA.getTime() + segundos * 1000).toISOString(),
    actor: "firmante",
    actor_user_id: null,
    ip: "88.17.25.120",
    user_agent: "Mozilla/5.0",
    datos,
  };
}

function encadenar(lista: EventoFirmaHasheable[]): EventoFirmaGuardado[] {
  const out: EventoFirmaGuardado[] = [];
  let anterior: string | null = null;
  for (const e of lista) {
    const hash = hashEvento(anterior, e);
    out.push({ ...e, hash_anterior: anterior, hash });
    anterior = hash;
  }
  return out;
}

describe("hash encadenado de firma_eventos", () => {
  const cadena = encadenar([
    evento("enlace_abierto", 0),
    evento("otp_validado", 30),
    evento("firmado", 90, { geo: { lat: 42.8782, lng: -8.5448 }, firma_sha256: "ab" }),
  ]);

  it("una cadena íntegra verifica y devuelve el último hash", () => {
    const r = verificarCadena(cadena);
    expect(r).toEqual({ ok: true, ultimoHash: cadena[2]!.hash });
  });

  it("el mismo evento con otro anterior da otro hash", () => {
    const e = evento("firmado", 1);
    expect(hashEvento(null, e)).not.toBe(hashEvento("x", e));
  });

  it("detecta un evento modificado", () => {
    const tocada = cadena.map((e) => ({ ...e }));
    tocada[1] = { ...tocada[1]!, ip: "1.2.3.4" };
    expect(verificarCadena(tocada)).toMatchObject({ ok: false, roto: 1 });
  });

  it("detecta un evento quitado del medio", () => {
    expect(verificarCadena([cadena[0]!, cadena[2]!])).toMatchObject({ ok: false, roto: 1 });
  });

  it("tolera el formato de fecha que devuelve Postgres", () => {
    const deBd = cadena.map((e) => ({ ...e, ocurrido_at: e.ocurrido_at.replace("Z", "+00:00") }));
    expect(verificarCadena(deBd).ok).toBe(true);
  });

  it("el orden de las claves de datos no cambia el hash", () => {
    const a = evento("firmado", 5, { x: 1, y: { b: 2, a: 1 } });
    const b = evento("firmado", 5, { y: { a: 1, b: 2 }, x: 1 });
    expect(hashEvento("h", a)).toBe(hashEvento("h", b));
  });
});

describe("código de un solo uso", () => {
  const CLAVE = "clave-servidor";
  const SOBRE = "sobre-1";
  const codigo = "123456";
  const base = {
    codigo_hash: hashCodigoOtp(codigo, SOBRE, CLAVE),
    expira_at: new Date(AHORA.getTime() + 5 * 60_000).toISOString(),
    intentos: 0,
    usado_at: null,
  };

  it("genera 6 cifras", () => {
    for (let i = 0; i < 20; i++) expect(generarCodigoOtp()).toMatch(/^\d{6}$/);
  });

  it("el hash está atado al sobre y a la clave", () => {
    expect(hashCodigoOtp(codigo, "otro", CLAVE)).not.toBe(base.codigo_hash);
    expect(hashCodigoOtp(codigo, SOBRE, "otra")).not.toBe(base.codigo_hash);
  });

  it("acepta el código bueno", () => {
    expect(evaluarIntentoOtp(base, hashCodigoOtp(codigo, SOBRE, CLAVE), AHORA)).toEqual({ tipo: "ok" });
  });

  it("cuenta los intentos restantes al fallar", () => {
    expect(evaluarIntentoOtp(base, hashCodigoOtp("000000", SOBRE, CLAVE), AHORA)).toEqual({
      tipo: "fallido",
      restantes: OTP_MAX_INTENTOS - 1,
    });
  });

  it("bloquea tras el máximo de intentos aunque el código sea bueno", () => {
    const agotado = { ...base, intentos: OTP_MAX_INTENTOS };
    expect(evaluarIntentoOtp(agotado, base.codigo_hash, AHORA)).toEqual({ tipo: "agotado" });
  });

  it("rechaza caducados, usados y la ausencia de código", () => {
    expect(evaluarIntentoOtp({ ...base, expira_at: AHORA.toISOString() }, base.codigo_hash, AHORA)).toEqual({
      tipo: "caducado",
    });
    expect(evaluarIntentoOtp({ ...base, usado_at: AHORA.toISOString() }, base.codigo_hash, AHORA)).toEqual({
      tipo: "usado",
    });
    expect(evaluarIntentoOtp(null, base.codigo_hash, AHORA)).toEqual({ tipo: "sin_codigo" });
  });

  it("normaliza lo que teclea el firmante", () => {
    expect(normalizarCodigo(" 123 456 ")).toBe("123456");
    expect(normalizarCodigo("12345")).toBeNull();
    expect(normalizarCodigo("12a456")).toBeNull();
  });

  it("limita los envíos: uno por minuto y cinco por hora", () => {
    expect(puedeEnviarOtp([], AHORA)).toEqual({ ok: true });
    const hace30s = new Date(AHORA.getTime() - 30_000).toISOString();
    expect(puedeEnviarOtp([hace30s], AHORA)).toMatchObject({ ok: false, motivo: "espera", segundos: 30 });
    const cinco = [5, 10, 15, 20, 25].map((m) => new Date(AHORA.getTime() - m * 60_000).toISOString());
    expect(puedeEnviarOtp(cinco, AHORA)).toMatchObject({ ok: false, motivo: "limite" });
    const viejos = [61, 70, 80, 90, 100].map((m) => new Date(AHORA.getTime() - m * 60_000).toISOString());
    expect(puedeEnviarOtp(viejos, AHORA)).toEqual({ ok: true });
  });

  it("enmascara el correo", () => {
    expect(enmascararCorreo("mario@correo.com")).toBe("m•••@correo.com");
  });
});

describe("token del enlace", () => {
  it("genera tokens con formato y su hash no es el token", () => {
    const t = generarToken();
    expect(tokenConFormato(t)).toBe(true);
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).not.toContain(t);
    expect(tokenConFormato("corto")).toBe(false);
    expect(tokenConFormato("a".repeat(40) + "'")).toBe(false);
  });
  it("código del sobre", () => {
    expect(generarCodigoSobre(AHORA)).toMatch(/^FR-2026-[2-9A-HJ-NP-Z]{6}$/);
  });
});

describe("caducidad y estados", () => {
  const base = {
    estado: "enviado",
    signed_at: null,
    cancelled_at: null,
    opened_at: null,
    sent_at: AHORA.toISOString(),
    expires_at: fechaCaducidad(AHORA).toISOString(),
    recordatorios_enviados: 0,
  };

  it("caduca a los 7 días", () => {
    expect(fechaCaducidad(AHORA).toISOString()).toBe("2026-12-12T10:00:00.000Z");
    expect(estadoEfectivo(base, new Date("2026-12-12T09:59:59Z"))).toBe("enviado");
    expect(estadoEfectivo(base, new Date("2026-12-12T10:00:00Z"))).toBe("caducado");
  });

  it("firmado y anulado mandan sobre la columna", () => {
    expect(estadoEfectivo({ ...base, signed_at: AHORA.toISOString() }, AHORA)).toBe("firmado");
    expect(estadoEfectivo({ ...base, cancelled_at: AHORA.toISOString() }, AHORA)).toBe("anulado");
    expect(estadoEfectivo({ ...base, estado: null, opened_at: AHORA.toISOString() }, AHORA)).toBe("abierto");
  });

  it("recordatorios a los días 2 y 5, máximo dos", () => {
    const dia = (d: number) => new Date(AHORA.getTime() + d * 86_400_000);
    expect(recordatorioQueToca(base, dia(1.9))).toBeNull();
    expect(recordatorioQueToca(base, dia(2))).toBe(1);
    expect(recordatorioQueToca({ ...base, recordatorios_enviados: 1 }, dia(4))).toBeNull();
    expect(recordatorioQueToca({ ...base, recordatorios_enviados: 1 }, dia(5))).toBe(2);
    expect(recordatorioQueToca({ ...base, recordatorios_enviados: 2 }, dia(6))).toBeNull();
    // Si el primero no salió a tiempo, el día 5 va directamente el segundo.
    expect(recordatorioQueToca(base, dia(5.5))).toBe(2);
    // Caducado, firmado o anulado: nada.
    expect(recordatorioQueToca({ ...base, recordatorios_enviados: 1 }, dia(7))).toBeNull();
    expect(recordatorioQueToca({ ...base, signed_at: AHORA.toISOString() }, dia(3))).toBeNull();
  });
});

describe("a qué contratos se puede mandar a firmar", () => {
  it("alquiler sí, renting no, compra solo si viene de una prueba gratuita", () => {
    expect(firmaRemotaPermitida({ plan_type: "rental", de_prueba_gratuita: false }).ok).toBe(true);
    expect(firmaRemotaPermitida({ plan_type: "renting", de_prueba_gratuita: true }).ok).toBe(false);
    expect(firmaRemotaPermitida({ plan_type: "cash", de_prueba_gratuita: true }).ok).toBe(true);
    expect(firmaRemotaPermitida({ plan_type: "cash", de_prueba_gratuita: false }).ok).toBe(false);
  });
});

describe("evidencias del navegador", () => {
  it("lee el dispositivo del user-agent", () => {
    expect(
      describirDispositivo(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
      ),
    ).toEqual({ tipo: "móvil", sistema: "iOS 17.4", navegador: "Safari" });
    expect(
      describirDispositivo(
        "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
      ),
    ).toEqual({ tipo: "móvil", sistema: "Android 14", navegador: "Chrome" });
    expect(describirDispositivo("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120.0").tipo).toBe("ordenador");
    expect(describirDispositivo(null).tipo).toBe("desconocido");
  });

  it("la ubicación nunca bloquea: lo que no cuadra queda como no disponible", () => {
    expect(normalizarGeo({ estado: "obtenida", lat: 42.1, lng: -8.5, precision_m: 12.34 })).toEqual({
      estado: "obtenida",
      lat: 42.1,
      lng: -8.5,
      precision_m: 12.3,
      motivo: null,
    });
    expect(normalizarGeo({ estado: "obtenida", lat: 120, lng: 0, precision_m: 5 }).estado).toBe("no_disponible");
    expect(normalizarGeo({ estado: "denegada" })).toMatchObject({ estado: "denegada", motivo: "Denegada por el firmante" });
    expect(normalizarGeo(null).estado).toBe("no_disponible");
  });

  it("valida la imagen de la firma", () => {
    expect(firmaPngValida("data:image/png;base64," + "A".repeat(600))).toBe(true);
    expect(firmaPngValida("data:image/jpeg;base64," + "A".repeat(600))).toBe(false);
    expect(firmaPngValida("data:image/png;base64,AAA")).toBe(false);
  });
});

describe("aceptación de la prueba gratuita a distancia (firma dibujada obligatoria)", () => {
  const FIRMA = "data:image/png;base64," + "A".repeat(600);
  const base = { conforme: true, acepta_privacidad: true, nombre_firmante: "  Ana López  ", firma_png: FIRMA };

  it("con casillas, nombre y firma la acepta", () => {
    const r = validarAceptacionPrueba(base);
    expect(r).toEqual({ ok: true, nombre: "Ana López", firmaPng: FIRMA });
  });

  it("sin firma dibujada la rechaza", () => {
    for (const firma_png of [undefined, "", "data:image/png;base64,AAAA", "data:image/jpeg;base64," + "A".repeat(600), 42]) {
      const r = validarAceptacionPrueba({ ...base, firma_png });
      expect(r).toEqual({ ok: false, error: "Dibuja tu firma antes de continuar." });
    }
  });

  it("sigue exigiendo conformidad, privacidad y nombre", () => {
    expect(validarAceptacionPrueba({ ...base, conforme: false }).ok).toBe(false);
    expect(validarAceptacionPrueba({ ...base, acepta_privacidad: "true" }).ok).toBe(false);
    expect(validarAceptacionPrueba({ ...base, nombre_firmante: "Al" }).ok).toBe(false);
  });
});
