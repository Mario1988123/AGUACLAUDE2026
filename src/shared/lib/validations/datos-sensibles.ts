// =============================================================================
// validations/datos-sensibles.ts
// Detector de IBAN y DNI/NIE dentro de textos libres (notas de leads y
// clientes). Auditoría 2026-12-03, I1: los comerciales apuntaban el IBAN
// completo en las notas, que ve cualquier rol con acceso a la ficha, y así se
// saltaban la regla «la cuenta bancaria solo la ve el administrador».
//
// Funciones puras: se usan en el servidor (al guardar, siempre) y en los
// formularios (para avisar antes de enviar). Sin lookbehind en las regex: el
// webview de iOS antiguo no lo entiende y rompería el paquete entero.
// =============================================================================

import { validateIBAN } from "./spanish";

const LETRAS_DNI = "TRWAGMYFPDXBNJZSQVHLCKE";

/** Longitud del IBAN por país (zona SEPA y vecinos habituales). */
const LONGITUD_IBAN: Record<string, number> = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18,
  EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28,
  IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31,
  NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27,
  VA: 22,
};

export type TipoDatoSensible = "iban" | "ccc" | "dni" | "nie";

export interface HallazgoSensible {
  tipo: TipoDatoSensible;
  /** Posición en el texto original (inicio incluido, fin excluido). */
  inicio: number;
  fin: number;
  /** Solo letras y números, sin separadores. */
  compacto: string;
}

const esAlfanum = (c: string | undefined) => !!c && /[0-9A-Za-z]/.test(c);
const esDigito = (c: string | undefined) => !!c && c >= "0" && c <= "9";
const esSeparador = (c: string | undefined) => c === " " || c === "-" || c === ".";

/**
 * Desde `inicio`, avanza por el texto tomando `n` caracteres alfanuméricos
 * separados como mucho por un espacio, guion o punto. Devuelve la posición
 * final (excluida) o -1 si no llega a `n`.
 */
function avanzarAlfanum(texto: string, inicio: number, n: number, soloDigitos: boolean): number {
  let i = inicio;
  let tomados = 0;
  while (i < texto.length && tomados < n) {
    const c = texto[i];
    if (soloDigitos ? esDigito(c) : esAlfanum(c)) {
      tomados++;
      i++;
      continue;
    }
    if (tomados > 0 && esSeparador(c) && (soloDigitos ? esDigito(texto[i + 1]) : esAlfanum(texto[i + 1]))) {
      i++;
      continue;
    }
    break;
  }
  return tomados === n ? i : -1;
}

function compactar(s: string): string {
  return s.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/** Dígitos de control de una cuenta española de 20 dígitos (CCC). */
function cccValida(d: string): boolean {
  if (!/^\d{20}$/.test(d)) return false;
  const pesos = [1, 2, 4, 8, 5, 10, 9, 7, 3, 6];
  const control = (digitos: string) => {
    let suma = 0;
    for (let i = 0; i < 10; i++) suma += Number(digitos[i]) * pesos[i]!;
    const r = 11 - (suma % 11);
    return r === 11 ? 0 : r === 10 ? 1 : r;
  };
  const dc1 = control("00" + d.slice(0, 8));
  const dc2 = control(d.slice(10));
  return d[8] === String(dc1) && d[9] === String(dc2);
}

function solapa(a: { inicio: number; fin: number }, lista: Array<{ inicio: number; fin: number }>) {
  return lista.some((b) => a.inicio < b.fin && b.inicio < a.fin);
}

/**
 * Busca IBAN (españoles y europeos) y cuentas españolas de 20 dígitos (CCC).
 * - «ES» + 22 dígitos cuenta como IBAN aunque falle el dígito de control: la
 *   forma es inequívoca y un IBAN con una errata sigue siendo un dato bancario.
 * - Otros países: longitud del país y dígito de control (mod 97) correctos.
 * - 20 dígitos sin prefijo: solo si cuadran los dígitos de control de la CCC.
 */
export function detectarIbans(texto: string | null | undefined): HallazgoSensible[] {
  if (!texto) return [];
  const hallazgos: HallazgoSensible[] = [];

  // 1) Prefijo de país + 2 dígitos.
  for (let i = 0; i < texto.length - 3; i++) {
    if (esAlfanum(texto[i - 1])) continue;
    const pais = texto.slice(i, i + 2).toUpperCase();
    const len = LONGITUD_IBAN[pais];
    if (!len || !/[A-Za-z]{2}/.test(texto.slice(i, i + 2))) continue;
    // Otros países: el prefijo en mayúsculas (evita palabras corrientes).
    if (pais !== "ES" && texto.slice(i, i + 2) !== pais) continue;
    let j = i + 2;
    if (esSeparador(texto[j])) j++;
    const fin = avanzarAlfanum(texto, j, len - 2, pais === "ES");
    if (fin < 0) continue;
    // Que no siga pegado otro carácter de la misma clase (sería otra cosa).
    const siguiente = texto[fin];
    if (pais === "ES" ? esDigito(siguiente) : esAlfanum(siguiente)) continue;
    const compacto = compactar(texto.slice(i, fin));
    if (!/^[A-Z]{2}\d{2}/.test(compacto)) continue;
    if (pais !== "ES" && !validateIBAN(compacto)) continue;
    hallazgos.push({ tipo: "iban", inicio: i, fin, compacto });
    i = fin - 1;
  }

  // 2) CCC española de 20 dígitos sin prefijo.
  for (let i = 0; i < texto.length; i++) {
    if (!esDigito(texto[i]) || esAlfanum(texto[i - 1])) continue;
    const fin = avanzarAlfanum(texto, i, 20, true);
    if (fin < 0) continue;
    if (esAlfanum(texto[fin])) continue;
    const compacto = compactar(texto.slice(i, fin));
    const h = { tipo: "ccc" as const, inicio: i, fin, compacto };
    if (cccValida(compacto) && !solapa(h, hallazgos)) {
      hallazgos.push(h);
      i = fin - 1;
    }
  }

  return hallazgos.sort((a, b) => a.inicio - b.inicio);
}

/** Busca DNI y NIE con la letra de control correcta. Solo detecta. */
export function detectarDocumentosIdentidad(texto: string | null | undefined): HallazgoSensible[] {
  if (!texto) return [];
  const hallazgos: HallazgoSensible[] = [];
  const re = /([XYZxyz][\s-]?\d{7}|\d{8})[\s-]?([A-Za-z])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    const inicio = m.index;
    const fin = inicio + m[0].length;
    if (esAlfanum(texto[inicio - 1]) || esAlfanum(texto[fin])) continue;
    const compacto = compactar(m[0]);
    const esNie = /^[XYZ]/.test(compacto);
    const numero = esNie
      ? Number({ X: "0", Y: "1", Z: "2" }[compacto[0] as "X" | "Y" | "Z"] + compacto.slice(1, 8))
      : Number(compacto.slice(0, 8));
    if (LETRAS_DNI[numero % 23] !== compacto[8]) continue;
    hallazgos.push({ tipo: esNie ? "nie" : "dni", inicio, fin, compacto });
  }
  return hallazgos;
}

/** «ES91 **** 1332»: 4 primeros y 4 últimos; el resto, tapado. */
export function mascaraCuenta(compacto: string): string {
  return `${compacto.slice(0, 4)} **** ${compacto.slice(-4)}`;
}

export function contieneIban(texto: string | null | undefined): boolean {
  return detectarIbans(texto).length > 0;
}

/**
 * Sustituye cada IBAN/CCC del texto por su máscara (4+4) y deja intacto todo
 * lo demás. Es idempotente: una máscara no vuelve a detectarse.
 */
export function enmascararIbans(texto: string): { texto: string; enmascarados: number } {
  const hallazgos = detectarIbans(texto);
  if (hallazgos.length === 0) return { texto, enmascarados: 0 };
  let salida = "";
  let cursor = 0;
  for (const h of hallazgos) {
    salida += texto.slice(cursor, h.inicio) + mascaraCuenta(h.compacto);
    cursor = h.fin;
  }
  salida += texto.slice(cursor);
  return { texto: salida, enmascarados: hallazgos.length };
}

/** Atajo para los guardados: null/undefined/"" pasan tal cual. */
export function notasSinIban<T extends string | null | undefined>(notas: T): T {
  if (!notas) return notas;
  return enmascararIbans(notas).texto as T;
}

/**
 * Primer IBAN VÁLIDO (dígito de control correcto) escrito en un texto, en
 * compacto y mayúsculas, o null. Sirve para rescatar el IBAN que el comercial
 * apunta en las notas del lead antes de taparlo (Mario 2026-12-04). Las CCC
 * de 20 dígitos y los IBAN con errata no se rescatan: no se guarda un dato
 * bancario que no cuadra.
 */
export function primerIbanValido(texto: string | null | undefined): string | null {
  for (const h of detectarIbans(texto)) {
    if (h.tipo === "iban" && validateIBAN(h.compacto)) return h.compacto;
  }
  return null;
}

/** Aviso único para todos los formularios con notas libres. */
export const AVISO_IBAN_EN_NOTAS =
  "Hemos tapado el número de cuenta que había en las notas: allí lo ve cualquiera con acceso a la ficha. " +
  "La cuenta bancaria se guarda en su apartado, que solo ve el administrador.";
