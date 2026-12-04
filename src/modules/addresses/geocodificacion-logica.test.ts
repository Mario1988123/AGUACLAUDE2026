import { describe, expect, it } from "vitest";
import {
  MAX_INTENTOS,
  cambiosTrasIntento,
  esGeocodificable,
  estadoDireccionSinLocalizar,
  filtroPendientes,
} from "./geocodificacion-logica";

const AHORA = new Date("2026-12-04T01:00:00.000Z");

describe("filtroPendientes", () => {
  it("nuevas, reintentos de hace más de 7 días y las 'none' de la cola antigua", () => {
    const f = filtroPendientes(AHORA);
    expect(f).toContain("and(geo_source.is.null,geo_intentado_at.is.null)");
    expect(f).toContain("and(geo_source.is.null,geo_intentado_at.lt.2026-11-27T01:00:00.000Z)");
    expect(f).toContain("and(geo_source.eq.none,geo_intentado_at.is.null)");
  });
});

describe("esGeocodificable", () => {
  it("pide calle y CP o población", () => {
    expect(esGeocodificable({ street: "Mayor", postal_code: "07300", city: null })).toBe(true);
    expect(esGeocodificable({ street: "Mayor", postal_code: null, city: "Inca" })).toBe(true);
    expect(esGeocodificable({ street: " ", postal_code: "07300", city: "Inca" })).toBe(false);
    expect(esGeocodificable({ street: "Mayor", postal_code: null, city: null })).toBe(false);
  });
});

describe("cambiosTrasIntento", () => {
  it("exacta: guarda coordenadas y reinicia intentos", () => {
    expect(cambiosTrasIntento({ geo_retries: 1, geo_intentado_at: "x" }, { tipo: "exacta", lat: 39.7, lng: 2.9 }, AHORA)).toEqual({
      latitude: 39.7,
      longitude: 2.9,
      geo_source: "geocoded",
      geo_retries: 0,
      geo_intentado_at: AHORA.toISOString(),
    });
  });

  it("primer fallo de la cola nueva: no cuenta los intentos de la antigua y deja para reintentar", () => {
    const c = cambiosTrasIntento({ geo_retries: 3, geo_intentado_at: null }, { tipo: "nada" }, AHORA);
    expect(c).toEqual({ geo_retries: 1, geo_intentado_at: AHORA.toISOString(), geo_source: null });
  });

  it(`al llegar a ${MAX_INTENTOS} fallos queda «no encontrada» (no se reintenta cada noche)`, () => {
    const c = cambiosTrasIntento({ geo_retries: 1, geo_intentado_at: "2026-11-20T01:00:00Z" }, { tipo: "aproximada" }, AHORA);
    expect(c).toMatchObject({ geo_retries: 2, geo_source: "none" });
    expect(c).not.toHaveProperty("latitude");
  });
});

describe("estadoDireccionSinLocalizar", () => {
  const base = { street: "Mayor", postal_code: "07300", city: "Inca" };
  it("distingue no encontrada, en cola e incompleta", () => {
    expect(estadoDireccionSinLocalizar({ ...base, geo_source: "none", geo_intentado_at: "x" }).clave).toBe("no_encontrada");
    expect(estadoDireccionSinLocalizar({ ...base, geo_source: "none", geo_intentado_at: null }).clave).toBe("en_cola");
    expect(estadoDireccionSinLocalizar({ ...base, geo_source: null, geo_intentado_at: null }).clave).toBe("en_cola");
    expect(estadoDireccionSinLocalizar({ ...base, street: null, geo_source: null, geo_intentado_at: null }).clave).toBe(
      "incompleta",
    );
  });
});
