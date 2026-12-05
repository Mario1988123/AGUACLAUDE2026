/**
 * Verificación pública de documentos firmados a distancia (/verificar).
 *
 * Solo datos mínimos: código del sobre, fecha de firma, huellas y estado del
 * sello de tiempo. NUNCA nombre, correo, DNI, IP, ubicación, empresa ni
 * contrato. Sin imports de servidor: se usa también en el navegador.
 */

export const CODIGO_SOBRE_RE = /^FR-\d{4}-[2-9A-HJ-NP-Z]{6}$/;

/** «fr-2026-abc234 » → «FR-2026-ABC234»; null si no tiene forma de código. */
export function normalizarCodigoSobre(entrada: unknown): string | null {
  if (typeof entrada !== "string") return null;
  let c: string;
  try {
    c = decodeURIComponent(entrada).trim().toUpperCase();
  } catch {
    return null;
  }
  return CODIGO_SOBRE_RE.test(c) ? c : null;
}

/** Huella SHA-256 tecleada o pegada (admite espacios, «:» y mayúsculas). */
export function normalizarHuella(entrada: unknown): string | null {
  if (typeof entrada !== "string") return null;
  const h = entrada.replace(/[\s:]/g, "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(h) ? h : null;
}

export type Coincidencia = "final" | "presentado" | null;

/** ¿La huella calculada es la del documento firmado o la del presentado? */
export function compararHuella(
  calculada: string,
  esperadas: { final: string | null; presentado: string | null },
): Coincidencia {
  const h = normalizarHuella(calculada);
  if (!h) return null;
  if (esperadas.final && h === esperadas.final.toLowerCase()) return "final";
  if (esperadas.presentado && h === esperadas.presentado.toLowerCase()) return "presentado";
  return null;
}

export interface FilaSobreVerificable {
  id: string;
  codigo: string | null;
  signed_at: string | null;
  estado: string | null;
  cancelled_at?: string | null;
  documento_final_sha256: string | null;
  documento_presentado_sha256: string | null;
}

export interface SelloVerificable {
  estado: "sellado" | "pendiente" | "fallido";
  tsa: string | null;
  numeroSerie: string | null;
  selladoAt: string | null;
}

/** Lo ÚNICO que sale a la página pública. */
export interface DocumentoVerificado {
  codigo: string | null;
  firmadoAt: string;
  huellaFinal: string;
  huellaPresentado: string | null;
  sello:
    | { estado: "sellado"; tsa: string | null; numeroSerie: string | null; selladoAt: string | null }
    | { estado: "pendiente" | "fallido" | "sin_sello" };
}

/**
 * Convierte la fila interna en la vista pública. Devuelve null si el sobre no
 * tiene documento final firmado (no hay nada que verificar).
 */
export function vistaVerificacion(
  fila: FilaSobreVerificable,
  sello: SelloVerificable | null | undefined,
): DocumentoVerificado | null {
  if (!fila.signed_at || !fila.documento_final_sha256) return null;
  return {
    codigo: fila.codigo,
    firmadoAt: fila.signed_at,
    huellaFinal: fila.documento_final_sha256,
    huellaPresentado: fila.documento_presentado_sha256,
    sello:
      sello?.estado === "sellado"
        ? { estado: "sellado", tsa: sello.tsa, numeroSerie: sello.numeroSerie, selladoAt: sello.selladoAt }
        : { estado: sello?.estado ?? "sin_sello" },
  };
}

export const ESTADO_SELLO_LABEL: Record<DocumentoVerificado["sello"]["estado"], string> = {
  sellado: "Sellado",
  pendiente: "Pendiente: se reintenta cada hora",
  fallido: "No obtenido: el servicio de sello no respondió",
  sin_sello: "Sin sello de tiempo",
};
