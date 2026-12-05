import { describe, expect, it, vi } from "vitest";
import {
  bytesAHex,
  comprobarSello,
  crearPeticionTsa,
  fechaGeneralizadaAIso,
  hexABytes,
  leerRespuestaTsa,
  pedirSelloTiempo,
} from "./sello-tiempo";
import {
  FREETSA_FECHA,
  FREETSA_HUELLA,
  FREETSA_NONCE,
  FREETSA_RESPUESTA_B64,
  FREETSA_SERIE,
  OPENSSL_PETICION_SIN_NONCE,
} from "./sello-tiempo.fixture";

const respuesta = () => new Uint8Array(Buffer.from(FREETSA_RESPUESTA_B64, "base64"));

describe("crearPeticionTsa", () => {
  it("sin nonce es idéntica byte a byte a la de openssl", () => {
    expect(bytesAHex(crearPeticionTsa(FREETSA_HUELLA, null))).toBe(OPENSSL_PETICION_SIN_NONCE);
  });

  it("con nonce añade un INTEGER positivo y sigue siendo DER", () => {
    const req = crearPeticionTsa(FREETSA_HUELLA, hexABytes("ff00000000000001"));
    const hex = bytesAHex(req);
    // Con el bit alto puesto, el entero lleva un 00 delante (9 bytes).
    expect(hex).toContain("020900ff00000000000001");
    expect(req[0]).toBe(0x30);
    expect(req[1]).toBe(req.length - 2);
  });

  it("rechaza una huella que no es SHA-256", () => {
    expect(() => crearPeticionTsa("abc", null)).toThrow();
  });
});

describe("leerRespuestaTsa (respuesta real de FreeTSA)", () => {
  it("extrae huella, serie, hora, nonce y nombre de la TSA", () => {
    const r = leerRespuestaTsa(respuesta());
    expect(r.concedido).toBe(true);
    if (!r.concedido) return;
    expect(r.info.algoritmo).toBe("sha256");
    expect(r.info.huella).toBe(FREETSA_HUELLA);
    expect(r.info.numeroSerie).toBe(FREETSA_SERIE);
    expect(r.info.fechaIso).toBe(FREETSA_FECHA);
    expect(r.info.nonce).toBe(FREETSA_NONCE);
    expect(r.info.tsa).toBe("www.freetsa.org");
    expect(r.info.politica).toMatch(/^\d+(\.\d+)+$/);
  });

  it("comprobarSello acepta la huella y el nonce correctos", () => {
    expect(comprobarSello(leerRespuestaTsa(respuesta()), FREETSA_HUELLA, FREETSA_NONCE).ok).toBe(true);
  });

  it("comprobarSello rechaza otra huella u otro nonce", () => {
    const r = leerRespuestaTsa(respuesta());
    expect(comprobarSello(r, "0".repeat(64), FREETSA_NONCE).ok).toBe(false);
    expect(comprobarSello(r, FREETSA_HUELLA, "1234").ok).toBe(false);
  });

  it("lanza con una respuesta truncada o con basura", () => {
    const b = respuesta();
    expect(() => leerRespuestaTsa(b.subarray(0, 200))).toThrow();
    expect(() => leerRespuestaTsa(Uint8Array.of(1, 2, 3))).toThrow();
  });

  it("lee un rechazo de la TSA (status 2 con texto)", () => {
    // SEQUENCE { SEQUENCE { INTEGER 2, SEQUENCE { UTF8String "bad" } } }
    const hex = "300c300a0201023005" + "0c03626164";
    expect(() => leerRespuestaTsa(hexABytes(hex.slice(0, -2)))).toThrow();
    const r = leerRespuestaTsa(hexABytes(hex));
    expect(r.concedido).toBe(false);
    if (!r.concedido) expect(r.detalle).toContain("bad");
  });
});

describe("fechaGeneralizadaAIso", () => {
  it("con y sin fracción de segundo", () => {
    expect(fechaGeneralizadaAIso("20261205080751Z")).toBe("2026-12-05T08:07:51.000Z");
    expect(fechaGeneralizadaAIso("20261205080751.25Z")).toBe("2026-12-05T08:07:51.250Z");
    expect(() => fechaGeneralizadaAIso("2026-12-05")).toThrow();
  });
});

describe("pedirSelloTiempo", () => {
  it("envía la petición DER y valida la respuesta", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/timestamp-query");
      expect(bytesAHex(new Uint8Array(init!.body as Buffer))).toBe(
        bytesAHex(crearPeticionTsa(FREETSA_HUELLA, hexABytes(FREETSA_NONCE))),
      );
      return new Response(respuesta(), { status: 200 });
    });
    const r = await pedirSelloTiempo(FREETSA_HUELLA, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      nonce: hexABytes(FREETSA_NONCE),
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.info.numeroSerie).toBe(FREETSA_SERIE);
      expect(r.tsr.length).toBeGreaterThan(1000);
    }
  });

  it("si el nonce no coincide (respuesta reutilizada) no la da por buena", async () => {
    const fetchImpl = async () => new Response(respuesta(), { status: 200 });
    const r = await pedirSelloTiempo(FREETSA_HUELLA, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      nonce: hexABytes("0102030405060708"),
    });
    expect(r.ok).toBe(false);
  });

  it("HTTP de error → no lanza, devuelve el motivo", async () => {
    const fetchImpl = async () => new Response("no", { status: 503 });
    const r = await pedirSelloTiempo(FREETSA_HUELLA, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toEqual({ ok: false, error: "La TSA respondió HTTP 503" });
  });

  it("si la TSA tarda más del límite, se corta y queda como tiempo agotado", async () => {
    const fetchImpl = (_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new Error("abortado")));
      });
    const r = await pedirSelloTiempo(FREETSA_HUELLA, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 30,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.tiempoAgotado).toBe(true);
  });

  it("huella no válida → error sin llamar a la TSA", async () => {
    const fetchImpl = vi.fn();
    const r = await pedirSelloTiempo("xyz", { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
