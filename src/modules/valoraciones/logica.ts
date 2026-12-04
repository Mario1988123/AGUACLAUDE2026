/**
 * Valoración del servicio + reseña + referido (investigación 2026-12-03,
 * B3/B4). Lógica pura, sin Supabase, para poder probarla.
 *
 * Flujo: al cerrar una instalación o un mantenimiento, el servidor crea UNA
 * fila en `valoraciones` por trabajo con un token aleatorio y manda el enlace
 * /valorar/[token] por correo. El cliente responde una sola vez (nota 1–5 y
 * comentario). Con nota ≥ 4 ve el botón de la reseña de Google (si la empresa
 * puso la URL) y el formulario «Recomienda a un amigo». Con nota ≤ 2 se avisa
 * a la oficina.
 */

export const DIAS_CADUCIDAD_VALORACION = 30;
/**
 * Mínimo de días entre dos peticiones al mismo cliente. Mario 2026-12-04: se
 * pide tras CADA servicio (instalación y mantenimiento), así que por defecto
 * 0 = sin tope. La empresa puede poner un tope en /configuracion/valoraciones
 * (company_settings.valoracion_dias_entre_peticiones).
 */
export const DIAS_ENTRE_PETICIONES = 0;
export const OPCIONES_DIAS_ENTRE_PETICIONES = [0, 7, 15, 30] as const;
const MAX_DIAS_ENTRE_PETICIONES = 365;

/** Valor guardado/recibido → días enteros entre 0 y 365 (0 si no es válido). */
export function normalizarDiasEntrePeticiones(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return DIAS_ENTRE_PETICIONES;
  return Math.min(MAX_DIAS_ENTRE_PETICIONES, Math.floor(n));
}
export const MAX_REFERIDOS_POR_VALORACION = 3;
export const NOTA_MINIMA_RESENA = 4;
export const NOTA_MAXIMA_AVISO = 2;

export type TipoTrabajo = "installation" | "maintenance";

export interface ValoracionEstado {
  expires_at: string;
  respondida_at: string | null;
  nota: number | null;
  referidos_creados: number;
}

export type EstadoEnlace = "pendiente" | "respondida" | "caducada";

export function estadoEnlace(v: ValoracionEstado, ahora: Date = new Date()): EstadoEnlace {
  if (v.respondida_at) return "respondida";
  if (new Date(v.expires_at).getTime() < ahora.getTime()) return "caducada";
  return "pendiente";
}

/** ¿Se le enseña la reseña de Google y el formulario del amigo? */
export function esValoracionPositiva(nota: number | null | undefined): boolean {
  return typeof nota === "number" && nota >= NOTA_MINIMA_RESENA;
}

export function necesitaAvisoOficina(nota: number): boolean {
  return nota <= NOTA_MAXIMA_AVISO;
}

/**
 * ¿Puede recomendar a otro amigo con este enlace? Respondida con nota ≥ 4,
 * bajo el tope y dentro de plazo (el plazo cuenta igual tras responder: el
 * enlace no sirve para meter leads para siempre).
 */
export function puedeRecomendar(v: ValoracionEstado, ahora: Date = new Date()): boolean {
  if (!v.respondida_at || !esValoracionPositiva(v.nota)) return false;
  if (v.referidos_creados >= MAX_REFERIDOS_POR_VALORACION) return false;
  return new Date(v.expires_at).getTime() >= ahora.getTime();
}

export interface RespuestaValoracion {
  nota: number;
  comentario: string | null;
}

/** Valida y normaliza la respuesta del cliente. */
export function validarRespuesta(
  input: { nota?: unknown; comentario?: unknown },
): { ok: true; valor: RespuestaValoracion } | { ok: false; error: string } {
  const nota = Number(input.nota);
  if (!Number.isInteger(nota) || nota < 1 || nota > 5) {
    return { ok: false, error: "Elige una nota del 1 al 5" };
  }
  const bruto = typeof input.comentario === "string" ? input.comentario.trim() : "";
  if (bruto.length > 2000) return { ok: false, error: "El comentario es demasiado largo (máximo 2000 caracteres)" };
  return { ok: true, valor: { nota, comentario: bruto || null } };
}

/** URL de reseñas: https y razonable. null si viene vacía o no vale. */
export function normalizarUrlResenas(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const u = url.trim();
  if (!u) return null;
  if (u.length > 500 || /\s/.test(u)) return null;
  try {
    const p = new URL(u);
    return p.protocol === "https:" ? p.toString() : null;
  } catch {
    return null;
  }
}

/** Nombre del amigo en nombre + apellidos (como el alta de referidos de la oficina). */
export function partirNombre(nombre: string): { first_name: string; last_name: string | null } {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);
  const first = partes.shift() ?? nombre.trim();
  return { first_name: first, last_name: partes.join(" ") || null };
}

/** ¿Se pide valoración por este trabajo? Solo instalaciones normales y mantenimientos. */
export function trabajoValorable(tipo: TipoTrabajo, kindInstalacion?: string | null): boolean {
  if (tipo === "maintenance") return true;
  return kindInstalacion === "normal";
}

/** Texto del tipo de trabajo para el cliente. */
export function textoTrabajo(tipo: TipoTrabajo): string {
  return tipo === "installation" ? "la instalación" : "la visita de mantenimiento";
}

export function etiquetaNota(nota: number): string {
  return ["", "Muy mal", "Mal", "Regular", "Bien", "Muy bien"][nota] ?? "";
}
