/**
 * Firma a distancia: lógica PURA (sin base de datos ni Next), para poder
 * probarla con vitest. docs/DISENO_FIRMA_REMOTA.md, fases 1 y 2.
 *
 * Aquí viven: hashes (documento, cadena de eventos, token, código), reglas del
 * código de un solo uso (OTP), caducidad y recordatorios, a qué contratos se
 * puede mandar a firmar, y la lectura del dispositivo y de la ubicación.
 */
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// Constantes (decisiones del diseño §5.2 y §5.4; [decide] fijas por ahora)
// ---------------------------------------------------------------------------
export const CADUCIDAD_DIAS = 7;
export const RECORDATORIO_DIAS = [2, 5] as const;
export const OTP_VALIDEZ_MIN = 10;
export const OTP_MAX_INTENTOS = 5;
export const OTP_MAX_ENVIOS_HORA = 5;
export const OTP_ESPERA_REENVIO_S = 60;
export const SESION_MIN = 60;
export const COOKIE_SESION = "firma_sesion";

const DIA_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Hashes
// ---------------------------------------------------------------------------
export function sha256Hex(datos: Uint8Array | string): string {
  return crypto.createHash("sha256").update(datos).digest("hex");
}

/** Token del enlace: 32 bytes aleatorios en base64url (256 bits). */
export function generarToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** El token nunca se guarda en claro: solo su SHA-256. */
export function hashToken(token: string): string {
  return sha256Hex(`firma-token:${token}`);
}

/** Valor de la cookie de sesión de firma (256 bits). */
export function generarValorSesion(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSesion(valor: string): string {
  return sha256Hex(`firma-sesion:${valor}`);
}

/** Formato aceptable de un token del enlace (evita consultas con basura). */
export function tokenConFormato(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(token);
}

/** Código del sobre: FR-AAAA-XXXXXX (sin letras confundibles). */
export function generarCodigoSobre(ahora: Date = new Date()): string {
  const alfabeto = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.randomBytes(6);
  let sufijo = "";
  for (const b of bytes) sufijo += alfabeto[b % alfabeto.length];
  return `FR-${ahora.getUTCFullYear()}-${sufijo}`;
}

// ---------------------------------------------------------------------------
// Cadena de eventos (§6): hash = SHA-256(hash_anterior + "\n" + JSON canónico)
// ---------------------------------------------------------------------------

/** JSON con las claves ordenadas y sin espacios; `undefined` se omite. */
export function jsonCanonico(valor: unknown): string {
  if (valor === null || valor === undefined) return "null";
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) return "null";
    return JSON.stringify(valor);
  }
  if (typeof valor === "string" || typeof valor === "boolean") return JSON.stringify(valor);
  if (valor instanceof Date) return JSON.stringify(valor.toISOString());
  if (Array.isArray(valor)) return `[${valor.map((v) => jsonCanonico(v)).join(",")}]`;
  if (typeof valor === "object") {
    const obj = valor as Record<string, unknown>;
    const claves = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${claves.map((k) => `${JSON.stringify(k)}:${jsonCanonico(obj[k])}`).join(",")}}`;
  }
  return "null";
}

export interface EventoFirmaHasheable {
  sobre_id: string;
  tipo: string;
  /** Hora del SERVIDOR en ISO 8601 (UTC). */
  ocurrido_at: string;
  actor: "sistema" | "empresa" | "firmante";
  actor_user_id: string | null;
  ip: string | null;
  user_agent: string | null;
  datos: Record<string, unknown>;
}

/** Normaliza lo que vuelve de la base de datos para recalcular el hash. */
export function contenidoHasheable(e: EventoFirmaHasheable): EventoFirmaHasheable {
  return {
    sobre_id: e.sobre_id,
    tipo: e.tipo,
    ocurrido_at: new Date(e.ocurrido_at).toISOString(),
    actor: e.actor,
    actor_user_id: e.actor_user_id ?? null,
    ip: e.ip ?? null,
    user_agent: e.user_agent ?? null,
    datos: e.datos ?? {},
  };
}

export function hashEvento(hashAnterior: string | null, evento: EventoFirmaHasheable): string {
  return sha256Hex(`${hashAnterior ?? ""}\n${jsonCanonico(contenidoHasheable(evento))}`);
}

export interface EventoFirmaGuardado extends EventoFirmaHasheable {
  hash_anterior: string | null;
  hash: string;
}

/**
 * Recorre la cadena (ordenada por inserción) y dice si está íntegra. Devuelve
 * el índice del primer eslabón roto si no lo está.
 */
export function verificarCadena(
  eventos: EventoFirmaGuardado[],
): { ok: true; ultimoHash: string | null } | { ok: false; roto: number; motivo: string } {
  let anterior: string | null = null;
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]!;
    if ((e.hash_anterior ?? null) !== anterior) {
      return { ok: false, roto: i, motivo: "El eslabón no apunta al anterior" };
    }
    if (hashEvento(anterior, e) !== e.hash) {
      return { ok: false, roto: i, motivo: "El contenido del evento no coincide con su hash" };
    }
    anterior = e.hash;
  }
  return { ok: true, ultimoHash: anterior };
}

// ---------------------------------------------------------------------------
// Código de un solo uso (OTP)
// ---------------------------------------------------------------------------
export function generarCodigoOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** HMAC del código atado al sobre: sin la clave del servidor no se puede atacar fuera de línea. */
export function hashCodigoOtp(codigo: string, sobreId: string, clave: string): string {
  return crypto.createHmac("sha256", clave).update(`${sobreId}:${codigo}`).digest("hex");
}

export function normalizarCodigo(entrada: unknown): string | null {
  if (typeof entrada !== "string") return null;
  const limpio = entrada.replace(/\s|-/g, "");
  return /^\d{6}$/.test(limpio) ? limpio : null;
}

function igualesSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export interface OtpGuardado {
  codigo_hash: string;
  expira_at: string;
  intentos: number;
  usado_at: string | null;
}

export type ResultadoOtp =
  | { tipo: "ok" }
  | { tipo: "sin_codigo" }
  | { tipo: "usado" }
  | { tipo: "caducado" }
  | { tipo: "agotado" }
  | { tipo: "fallido"; restantes: number };

/**
 * Decide qué pasa con un intento. Si devuelve «fallido», quien llama suma el
 * intento EN LA BASE DE DATOS (actualización condicional) antes de responder.
 */
export function evaluarIntentoOtp(
  otp: OtpGuardado | null,
  codigoHashIntroducido: string,
  ahora: Date,
): ResultadoOtp {
  if (!otp) return { tipo: "sin_codigo" };
  if (otp.usado_at) return { tipo: "usado" };
  if (new Date(otp.expira_at).getTime() <= ahora.getTime()) return { tipo: "caducado" };
  if (otp.intentos >= OTP_MAX_INTENTOS) return { tipo: "agotado" };
  if (igualesSeguro(otp.codigo_hash, codigoHashIntroducido)) return { tipo: "ok" };
  return { tipo: "fallido", restantes: Math.max(0, OTP_MAX_INTENTOS - otp.intentos - 1) };
}

/**
 * ¿Se puede mandar otro código? Máx. OTP_MAX_ENVIOS_HORA por hora y uno cada
 * OTP_ESPERA_REENVIO_S segundos. `enviosUltimaHora` en orden cualquiera.
 */
export function puedeEnviarOtp(
  enviosUltimaHora: string[],
  ahora: Date,
): { ok: true } | { ok: false; motivo: "espera" | "limite"; segundos: number } {
  const t = ahora.getTime();
  const recientes = enviosUltimaHora
    .map((s) => new Date(s).getTime())
    .filter((x) => Number.isFinite(x) && t - x < 60 * 60 * 1000)
    .sort((a, b) => b - a);
  if (recientes.length >= OTP_MAX_ENVIOS_HORA) {
    const masAntiguo = recientes[recientes.length - 1]!;
    return { ok: false, motivo: "limite", segundos: Math.ceil((masAntiguo + 3600_000 - t) / 1000) };
  }
  const ultimo = recientes[0];
  if (ultimo !== undefined && t - ultimo < OTP_ESPERA_REENVIO_S * 1000) {
    return { ok: false, motivo: "espera", segundos: Math.ceil((ultimo + OTP_ESPERA_REENVIO_S * 1000 - t) / 1000) };
  }
  return { ok: true };
}

/** m•••@correo.com */
export function enmascararCorreo(email: string): string {
  const [usuario, dominio] = email.split("@");
  if (!usuario || !dominio) return "•••";
  return `${usuario[0]}•••@${dominio}`;
}

// ---------------------------------------------------------------------------
// Estados, caducidad y recordatorios
// ---------------------------------------------------------------------------
export type EstadoSobre =
  | "borrador"
  | "enviado"
  | "abierto"
  | "verificado"
  | "datos_completos"
  | "firmado"
  | "caducado"
  | "anulado";

export interface SobreParaEstado {
  estado?: string | null;
  signed_at: string | null;
  cancelled_at: string | null;
  expires_at: string;
  opened_at?: string | null;
}

/** Estado real: lo firmado, anulado o caducado manda sobre la columna. */
export function estadoEfectivo(s: SobreParaEstado, ahora: Date): EstadoSobre {
  if (s.signed_at) return "firmado";
  if (s.cancelled_at) return "anulado";
  // Alta a distancia esperando aprobación de precio: aún sin enlace.
  if (s.estado === "borrador") return "borrador";
  if (new Date(s.expires_at).getTime() <= ahora.getTime()) return "caducado";
  if (s.estado === "verificado" || s.estado === "abierto" || s.estado === "enviado" || s.estado === "datos_completos") {
    return s.estado;
  }
  return s.opened_at ? "abierto" : "enviado";
}

export function estaPendiente(estado: EstadoSobre): boolean {
  return estado === "enviado" || estado === "abierto" || estado === "verificado" || estado === "datos_completos";
}

export function fechaCaducidad(desde: Date, dias: number = CADUCIDAD_DIAS): Date {
  return new Date(desde.getTime() + dias * DIA_MS);
}

/**
 * ¿Toca recordatorio? 1.º a los 2 días del envío, 2.º a los 5; máximo 2 y
 * nunca si ya no está pendiente. Devuelve el número de recordatorio o null.
 */
export function recordatorioQueToca(
  s: SobreParaEstado & { sent_at: string; recordatorios_enviados: number | null },
  ahora: Date,
): 1 | 2 | null {
  if (!estaPendiente(estadoEfectivo(s, ahora))) return null;
  const enviados = s.recordatorios_enviados ?? 0;
  const dias = (ahora.getTime() - new Date(s.sent_at).getTime()) / DIA_MS;
  if (enviados === 0 && dias >= RECORDATORIO_DIAS[0]) return dias >= RECORDATORIO_DIAS[1] ? 2 : 1;
  if (enviados === 1 && dias >= RECORDATORIO_DIAS[1]) return 2;
  return null;
}

// ---------------------------------------------------------------------------
// A qué contratos se puede mandar a firmar (Mario 2026-12-05, §14 P4/P5)
// ---------------------------------------------------------------------------
export function firmaRemotaPermitida(c: {
  plan_type: string | null;
  de_prueba_gratuita: boolean;
}): { ok: true } | { ok: false; motivo: string } {
  if (c.plan_type === "rental") return { ok: true };
  if (c.plan_type === "renting") {
    return { ok: false, motivo: "El renting con financiera se firma en el sistema de la financiera, no a distancia." };
  }
  if (c.de_prueba_gratuita) return { ok: true };
  return { ok: false, motivo: "La firma a distancia es solo para alquileres y pruebas gratuitas." };
}

// ---------------------------------------------------------------------------
// Dispositivo (leído del user-agent) y ubicación
// ---------------------------------------------------------------------------
export interface Dispositivo {
  tipo: "móvil" | "tableta" | "ordenador" | "desconocido";
  sistema: string;
  navegador: string;
}

export function describirDispositivo(ua: string | null | undefined): Dispositivo {
  const u = ua ?? "";
  if (!u) return { tipo: "desconocido", sistema: "Desconocido", navegador: "Desconocido" };
  const tableta = /iPad|Tablet|(Android(?!.*Mobile))/i.test(u);
  const movil = !tableta && /Mobi|iPhone|Android/i.test(u);
  let sistema = "Otro";
  const ios = /(?:iPhone|iPad|iPod).*?OS (\d+)[_.](\d+)/i.exec(u);
  const android = /Android (\d+(?:\.\d+)?)/i.exec(u);
  if (ios) sistema = `iOS ${ios[1]}.${ios[2]}`;
  else if (android) sistema = `Android ${android[1]}`;
  else if (/Windows NT/i.test(u)) sistema = "Windows";
  else if (/Mac OS X|Macintosh/i.test(u)) sistema = "macOS";
  else if (/CrOS/i.test(u)) sistema = "ChromeOS";
  else if (/Linux/i.test(u)) sistema = "Linux";
  let navegador = "Otro";
  if (/Edg\//i.test(u)) navegador = "Edge";
  else if (/SamsungBrowser/i.test(u)) navegador = "Samsung Internet";
  else if (/OPR\/|Opera/i.test(u)) navegador = "Opera";
  else if (/Firefox|FxiOS/i.test(u)) navegador = "Firefox";
  else if (/CriOS|Chrome\//i.test(u)) navegador = "Chrome";
  else if (/Safari\//i.test(u)) navegador = "Safari";
  return { tipo: tableta ? "tableta" : movil ? "móvil" : "ordenador", sistema, navegador };
}

export type GeoEstado = "obtenida" | "denegada" | "no_disponible" | "tiempo_agotado";

export interface GeoNormalizada {
  estado: GeoEstado;
  lat: number | null;
  lng: number | null;
  precision_m: number | null;
  motivo: string | null;
}

export const MOTIVO_GEO: Record<Exclude<GeoEstado, "obtenida">, string> = {
  denegada: "Denegada por el firmante",
  no_disponible: "El dispositivo no la ofrece",
  tiempo_agotado: "Tiempo agotado al leerla",
};

/** Valida lo que manda el navegador. Nunca bloquea la firma: si algo no cuadra, queda «no disponible». */
export function normalizarGeo(entrada: unknown): GeoNormalizada {
  const e = (entrada ?? {}) as Record<string, unknown>;
  const estado = e.estado;
  if (estado === "obtenida") {
    const lat = Number(e.lat);
    const lng = Number(e.lng);
    const prec = Number(e.precision_m);
    if (
      Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
      Number.isFinite(lng) && lng >= -180 && lng <= 180 &&
      Number.isFinite(prec) && prec >= 0 && prec <= 1_000_000
    ) {
      return { estado: "obtenida", lat, lng, precision_m: Math.round(prec * 10) / 10, motivo: null };
    }
    return { estado: "no_disponible", lat: null, lng: null, precision_m: null, motivo: "Lectura no válida" };
  }
  if (estado === "denegada" || estado === "no_disponible" || estado === "tiempo_agotado") {
    return { estado, lat: null, lng: null, precision_m: null, motivo: MOTIVO_GEO[estado] };
  }
  return { estado: "no_disponible", lat: null, lng: null, precision_m: null, motivo: MOTIVO_GEO.no_disponible };
}

/** Comprueba que la firma es un PNG en data URL razonable (≤ 600 KB). */
export function firmaPngValida(dataUrl: unknown): dataUrl is string {
  if (typeof dataUrl !== "string") return false;
  if (!dataUrl.startsWith("data:image/png;base64,")) return false;
  return dataUrl.length >= 500 && dataUrl.length <= 800_000;
}

export { CASILLA_ACEPTO, AVISO_EVIDENCIAS, TEXTO_UBICACION, TIPO_EVENTO_LABEL } from "./textos";

/**
 * Prueba gratuita a distancia (Mario 2026-12-05): además de la casilla de
 * conformidad, la privacidad y el nombre escrito, el cliente FIRMA con el dedo
 * o el ratón (la firma no le obliga a quedarse el equipo ni a pagar nada).
 * Sin firma dibujada válida, el servidor rechaza la aceptación.
 */
export function validarAceptacionPrueba(
  i: { conforme?: unknown; acepta_privacidad?: unknown; nombre_firmante?: unknown; firma_png?: unknown },
  maxNombre = 120,
): { ok: true; nombre: string; firmaPng: string } | { ok: false; error: string } {
  if (i.conforme !== true) return { ok: false, error: "Marca que estás conforme con las condiciones de la prueba." };
  if (i.acepta_privacidad !== true) {
    return { ok: false, error: "Marca que has leído la información sobre protección de datos." };
  }
  const nombre = (typeof i.nombre_firmante === "string" ? i.nombre_firmante : "").trim().slice(0, maxNombre);
  if (nombre.length < 3) return { ok: false, error: "Escribe tu nombre y apellidos." };
  if (!firmaPngValida(i.firma_png)) return { ok: false, error: "Dibuja tu firma antes de continuar." };
  return { ok: true, nombre, firmaPng: i.firma_png };
}
