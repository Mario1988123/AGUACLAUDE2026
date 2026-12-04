import { describe, expect, it } from "vitest";
import {
  MAX_INTENTOS,
  cambiosTrasIntento,
  esGeocodificable,
  estadoDireccionSinLocalizar,
  filtroPendientes,
  priorizarLote,
} from "./geocodificacion-logica";

const AHORA = new Date("2026-12-04T01:00:00.000Z");

describe("filtroPendientes", () => {
  it("nuevas, reintentos de hace más de 7 días y las 'none' de la cola antigua", () => {
    const f = filtroPendientes(AHORA);
    expect(f).toContain("and(latitude.is.null,geo_source.is.null,geo_intentado_at.is.null)");
    expect(f).toContain("and(latitude.is.null,geo_source.is.null,geo_intentado_at.lt.2026-11-27T01:00:00.000Z)");
    expect(f).toContain("and(latitude.is.null,geo_source.eq.none,geo_intentado_at.is.null)");
  });
  it("las aproximadas vuelven a la cola una vez más a la semana", () => {
    expect(filtroPendientes(AHORA)).toContain(
      "and(geo_precision.in.(calle,municipio),geo_retries.lt.2,geo_intentado_at.lt.2026-11-27T01:00:00.000Z)",
    );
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
    expect(
      cambiosTrasIntento(
        { geo_retries: 1, geo_intentado_at: "x", latitude: null, geo_precision: null },
        { tipo: "exacta", lat: 39.7, lng: 2.9 },
        AHORA,
      ),
    ).toEqual({
      latitude: 39.7,
      longitude: 2.9,
      geo_source: "geocoded",
      geo_precision: "exacta",
      geo_retries: 0,
      geo_intentado_at: AHORA.toISOString(),
    });
  });

  it("primer fallo de la cola nueva: no cuenta los intentos de la antigua y deja para reintentar", () => {
    const c = cambiosTrasIntento(
      { geo_retries: 3, geo_intentado_at: null, latitude: null, geo_precision: null },
      { tipo: "nada" },
      AHORA,
    );
    expect(c).toEqual({ geo_retries: 1, geo_intentado_at: AHORA.toISOString(), geo_source: null });
  });

  it(`al llegar a ${MAX_INTENTOS} fallos queda «no encontrada» (no se reintenta cada noche)`, () => {
    const c = cambiosTrasIntento(
      { geo_retries: 1, geo_intentado_at: "2026-11-20T01:00:00Z", latitude: null, geo_precision: null },
      { tipo: "aproximada", precision: "municipio" },
      AHORA,
    );
    expect(c).toMatchObject({ geo_retries: 2, geo_source: "none" });
    expect(c).not.toHaveProperty("latitude");
  });

  it("aproximada con coordenadas: se guarda marcada y queda para un reintento", () => {
    const c = cambiosTrasIntento(
      { geo_retries: 0, geo_intentado_at: null, latitude: null, geo_precision: null },
      { tipo: "aproximada", precision: "calle", lat: 39.7, lng: 2.9 },
      AHORA,
    );
    expect(c).toEqual({
      latitude: 39.7,
      longitude: 2.9,
      geo_source: "geocoded",
      geo_precision: "calle",
      geo_retries: 1,
      geo_intentado_at: AHORA.toISOString(),
    });
  });

  it("una aproximada mejora a exacta o de pueblo a calle, nunca empeora", () => {
    const deCalle = { geo_retries: 1, geo_intentado_at: "2026-11-20T01:00:00Z", latitude: 39, geo_precision: "calle" };
    expect(cambiosTrasIntento(deCalle, { tipo: "exacta", lat: 39.7, lng: 2.9 }, AHORA)).toMatchObject({
      geo_precision: "exacta",
      latitude: 39.7,
    });
    // De calle a pueblo: no se toca, solo cuenta el intento (y sale de la cola).
    expect(
      cambiosTrasIntento(deCalle, { tipo: "aproximada", precision: "municipio", lat: 1, lng: 1 }, AHORA),
    ).toEqual({ geo_retries: 2, geo_intentado_at: AHORA.toISOString() });
    expect(cambiosTrasIntento(deCalle, { tipo: "nada" }, AHORA)).toEqual({
      geo_retries: 2,
      geo_intentado_at: AHORA.toISOString(),
    });
    const dePueblo = { ...deCalle, geo_precision: "municipio" };
    expect(
      cambiosTrasIntento(dePueblo, { tipo: "aproximada", precision: "calle", lat: 1, lng: 2 }, AHORA),
    ).toMatchObject({ geo_precision: "calle", latitude: 1, longitude: 2 });
  });

  it("una exacta o una chincheta a mano no se pisan nunca", () => {
    const exacta = { geo_retries: 0, geo_intentado_at: "x", latitude: 39, geo_precision: "exacta" };
    expect(cambiosTrasIntento(exacta, { tipo: "exacta", lat: 1, lng: 1 }, AHORA)).not.toHaveProperty("latitude");
    const aMano = { geo_retries: 0, geo_intentado_at: null, latitude: 39, geo_precision: null };
    expect(
      cambiosTrasIntento(aMano, { tipo: "aproximada", precision: "calle", lat: 1, lng: 1 }, AHORA),
    ).not.toHaveProperty("latitude");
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
    expect(
      estadoDireccionSinLocalizar({ ...base, geo_source: "geocoded", geo_intentado_at: "x", latitude: 39, geo_precision: "calle" }),
    ).toEqual({ clave: "aproximada", texto: "Aproximada: centro de la calle" });
  });
});

describe("priorizarLote", () => {
  it("primero las direcciones con visita próxima, sin repetir y sin pasar del máximo", () => {
    const d = (id: string) => ({ id });
    expect(priorizarLote([d("v1"), d("v2")], [d("a"), d("v1"), d("b"), d("c")], 4).map((x) => x.id)).toEqual([
      "v1",
      "v2",
      "a",
      "b",
    ]);
    expect(priorizarLote([d("v1"), d("v2")], [d("a")], 1).map((x) => x.id)).toEqual(["v1"]);
  });
});
