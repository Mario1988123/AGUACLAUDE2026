import { describe, expect, it } from "vitest";
import {
  normalizarDiasEntrePeticiones,
  esValoracionPositiva,
  estadoEnlace,
  necesitaAvisoOficina,
  normalizarUrlResenas,
  partirNombre,
  puedeRecomendar,
  trabajoValorable,
  validarRespuesta,
  type ValoracionEstado,
} from "./logica";

const ahora = new Date("2026-12-04T10:00:00Z");
const enDias = (d: number) => new Date(ahora.getTime() + d * 86_400_000).toISOString();
const base: ValoracionEstado = { expires_at: enDias(10), respondida_at: null, nota: null, referidos_creados: 0 };

describe("valoraciones: estado del enlace", () => {
  it("pendiente, caducada y respondida", () => {
    expect(estadoEnlace(base, ahora)).toBe("pendiente");
    expect(estadoEnlace({ ...base, expires_at: enDias(-1) }, ahora)).toBe("caducada");
    expect(estadoEnlace({ ...base, respondida_at: enDias(-1), nota: 5 }, ahora)).toBe("respondida");
    // Respondida gana a caducada: el cliente ve «gracias», no «enlace no válido».
    expect(estadoEnlace({ ...base, expires_at: enDias(-1), respondida_at: enDias(-5), nota: 4 }, ahora)).toBe("respondida");
  });
});

describe("valoraciones: respuesta", () => {
  it("solo notas enteras del 1 al 5", () => {
    expect(validarRespuesta({ nota: 5 }).ok).toBe(true);
    expect(validarRespuesta({ nota: 0 }).ok).toBe(false);
    expect(validarRespuesta({ nota: 6 }).ok).toBe(false);
    expect(validarRespuesta({ nota: 3.5 }).ok).toBe(false);
    expect(validarRespuesta({ nota: "x" }).ok).toBe(false);
  });

  it("comentario recortado, vacío = null, demasiado largo = error", () => {
    const r = validarRespuesta({ nota: 4, comentario: "  muy bien  " });
    expect(r.ok && r.valor.comentario).toBe("muy bien");
    const v = validarRespuesta({ nota: 4, comentario: "   " });
    expect(v.ok && v.valor.comentario).toBeNull();
    expect(validarRespuesta({ nota: 4, comentario: "x".repeat(2001) }).ok).toBe(false);
  });

  it("≥4 abre reseña y referido; ≤2 avisa a la oficina; 3 ni una cosa ni otra", () => {
    expect(esValoracionPositiva(4)).toBe(true);
    expect(esValoracionPositiva(3)).toBe(false);
    expect(esValoracionPositiva(null)).toBe(false);
    expect(necesitaAvisoOficina(2)).toBe(true);
    expect(necesitaAvisoOficina(3)).toBe(false);
  });
});

describe("valoraciones: recomendar a un amigo", () => {
  const respondida = { ...base, respondida_at: enDias(-1), nota: 5 };
  it("solo con nota alta, bajo el tope y en plazo", () => {
    expect(puedeRecomendar(respondida, ahora)).toBe(true);
    expect(puedeRecomendar(base, ahora)).toBe(false);
    expect(puedeRecomendar({ ...respondida, nota: 3 }, ahora)).toBe(false);
    expect(puedeRecomendar({ ...respondida, referidos_creados: 3 }, ahora)).toBe(false);
    expect(puedeRecomendar({ ...respondida, expires_at: enDias(-1) }, ahora)).toBe(false);
  });

  it("parte el nombre en nombre y apellidos", () => {
    expect(partirNombre("  Ana  García López ")).toEqual({ first_name: "Ana", last_name: "García López" });
    expect(partirNombre("Ana")).toEqual({ first_name: "Ana", last_name: null });
  });
});

describe("valoraciones: configuración y trabajos", () => {
  it("URL de reseñas: solo https", () => {
    expect(normalizarUrlResenas("https://g.page/r/abc/review")).toBe("https://g.page/r/abc/review");
    expect(normalizarUrlResenas("http://g.page/r/abc")).toBeNull();
    expect(normalizarUrlResenas("javascript:alert(1)")).toBeNull();
    expect(normalizarUrlResenas("https://a b")).toBeNull();
    expect(normalizarUrlResenas("")).toBeNull();
    expect(normalizarUrlResenas(null)).toBeNull();
  });

  it("se valoran instalaciones normales y mantenimientos, no retiradas ni pruebas", () => {
    expect(trabajoValorable("installation", "normal")).toBe(true);
    expect(trabajoValorable("installation", "uninstall")).toBe(false);
    expect(trabajoValorable("installation", "free_trial")).toBe(false);
    expect(trabajoValorable("installation", "relocation")).toBe(false);
    expect(trabajoValorable("maintenance")).toBe(true);
  });
});

describe("normalizarDiasEntrePeticiones", () => {
  it("0 por defecto y entero entre 0 y 365", () => {
    expect(normalizarDiasEntrePeticiones(undefined)).toBe(0);
    expect(normalizarDiasEntrePeticiones(null)).toBe(0);
    expect(normalizarDiasEntrePeticiones("30")).toBe(30);
    expect(normalizarDiasEntrePeticiones(-3)).toBe(0);
    expect(normalizarDiasEntrePeticiones(7.8)).toBe(7);
    expect(normalizarDiasEntrePeticiones(9999)).toBe(365);
    expect(normalizarDiasEntrePeticiones("abc")).toBe(0);
  });
});
