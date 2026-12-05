/**
 * Sello de tiempo RFC 3161 (fase 3 de la firma a distancia, respuesta P3 de
 * Mario: sin coste → TSA gratuita y no cualificada, por defecto FreeTSA).
 *
 * Sin dependencias: la petición (TimeStampReq) se codifica a mano en DER y de
 * la respuesta (TimeStampResp) se lee lo justo con un lector ASN.1 mínimo
 * (solo DER, longitudes definidas). NO se valida aquí la firma CMS de la TSA:
 * se comprueba que el sello es sobre NUESTRA huella y con NUESTRO nonce, y la
 * respuesta completa (.tsr) se guarda para validarla fuera con
 * `openssl ts -verify -digest <huella> -in sello.tsr -CAfile cacert.pem`.
 *
 * Sin base de datos ni «server-only»: se prueba con una respuesta real.
 */
import crypto from "node:crypto";

export const TSA_POR_DEFECTO = {
  nombre: "FreeTSA (freetsa.org), gratuita y no cualificada",
  url: "https://freetsa.org/tsr",
} as const;

/** Si la TSA tarda más, se deja pendiente y el cron horario reintenta. */
export const TSA_TIMEOUT_MS = 8_000;
/** Intentos (firma + cron horario) antes de darlo por fallido. */
export const TSA_MAX_INTENTOS = 24;
const TSA_MAX_BYTES = 64 * 1024;

const OID_SHA256 = "2.16.840.1.101.3.4.2.1";
const OID_SIGNED_DATA = "1.2.840.113549.1.7.2";
const OID_TST_INFO = "1.2.840.113549.1.9.16.1.4";
const OID_CN = "2.5.4.3";
const OID_O = "2.5.4.10";

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

export function hexABytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error("Hexadecimal no válido");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesAHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

/** Entero sin signo en hex, sin ceros a la izquierda ("0" si es cero). */
function hexEntero(hex: string): string {
  const s = hex.toLowerCase().replace(/^0+/, "");
  return s === "" ? "0" : s;
}

function concatenar(partes: Uint8Array[]): Uint8Array {
  const total = partes.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Codificación DER (solo lo que necesita la petición)
// ---------------------------------------------------------------------------

function longitudDer(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) bytes.unshift(x & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function tlv(tag: number, contenido: Uint8Array): Uint8Array {
  return concatenar([Uint8Array.of(tag), longitudDer(contenido.length), contenido]);
}

/** INTEGER positivo a partir de sus bytes big-endian. */
function enteroDer(bytes: Uint8Array): Uint8Array {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  let v: Uint8Array = bytes.slice(i);
  if (v.length === 0) v = Uint8Array.of(0);
  if (v[0]! & 0x80) v = concatenar([Uint8Array.of(0), v]);
  return tlv(0x02, v);
}

function oidDer(oid: string): Uint8Array {
  const partes = oid.split(".").map(Number);
  const out: number[] = [partes[0]! * 40 + partes[1]!];
  for (const p of partes.slice(2)) {
    const grupo: number[] = [p & 0x7f];
    for (let x = Math.floor(p / 128); x > 0; x = Math.floor(x / 128)) grupo.unshift((x & 0x7f) | 0x80);
    out.push(...grupo);
  }
  return tlv(0x06, Uint8Array.from(out));
}

/**
 * TimeStampReq (RFC 3161 §2.4.1) sobre una huella SHA-256:
 *   SEQUENCE { version 1, messageImprint { sha256, huella }, nonce?, certReq TRUE }
 * Con nonce null sale idéntica a `openssl ts -query -sha256 -cert -no_nonce`.
 */
export function crearPeticionTsa(huellaHex: string, nonce: Uint8Array | null): Uint8Array {
  const huella = normalizarHuellaHex(huellaHex);
  if (!huella) throw new Error("La huella debe ser un SHA-256 en hexadecimal");
  const algoritmo = tlv(0x30, concatenar([oidDer(OID_SHA256), Uint8Array.of(0x05, 0x00)]));
  const imprint = tlv(0x30, concatenar([algoritmo, tlv(0x04, hexABytes(huella))]));
  const partes = [enteroDer(Uint8Array.of(1)), imprint];
  if (nonce) partes.push(enteroDer(nonce));
  partes.push(Uint8Array.of(0x01, 0x01, 0xff)); // certReq TRUE: el .tsr trae el certificado de la TSA
  return tlv(0x30, concatenar(partes));
}

export function normalizarHuellaHex(entrada: unknown): string | null {
  if (typeof entrada !== "string") return null;
  const h = entrada.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(h) ? h : null;
}

// ---------------------------------------------------------------------------
// Lectura DER mínima
// ---------------------------------------------------------------------------

interface Nodo {
  tag: number;
  /** Inicio del contenido. */
  ini: number;
  /** Fin del contenido (exclusivo). */
  fin: number;
  /** Inicio del TLV completo (cabecera incluida). */
  tlvIni: number;
}

function leerNodo(b: Uint8Array, pos: number, limite: number = b.length): Nodo {
  if (pos + 2 > limite) throw new Error("ASN.1 truncado");
  const tag = b[pos]!;
  if ((tag & 0x1f) === 0x1f) throw new Error("ASN.1: etiqueta de varios bytes no admitida");
  let p = pos + 1;
  let len = b[p++]!;
  if (len === 0x80) throw new Error("ASN.1: longitud indefinida (no es DER)");
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4 || p + n > limite) throw new Error("ASN.1: longitud no válida");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[p++]!;
  }
  if (p + len > limite) throw new Error("ASN.1 truncado");
  return { tag, ini: p, fin: p + len, tlvIni: pos };
}

function hijos(b: Uint8Array, n: Nodo): Nodo[] {
  const out: Nodo[] = [];
  let p = n.ini;
  while (p < n.fin) {
    const h = leerNodo(b, p, n.fin);
    out.push(h);
    p = h.fin;
  }
  return out;
}

function exigir(n: Nodo | undefined, tag: number, que: string): Nodo {
  if (!n || n.tag !== tag) throw new Error(`Respuesta de sello no válida (${que})`);
  return n;
}

function oidTexto(b: Uint8Array, n: Nodo): string {
  const v = b.subarray(n.ini, n.fin);
  if (v.length === 0) throw new Error("OID vacío");
  const partes: number[] = [Math.floor(v[0]! / 40), v[0]! % 40];
  let acc = 0;
  for (const x of v.subarray(1)) {
    acc = acc * 128 + (x & 0x7f);
    if (!(x & 0x80)) {
      partes.push(acc);
      acc = 0;
    }
  }
  return partes.join(".");
}

function enteroHex(b: Uint8Array, n: Nodo): string {
  return hexEntero(bytesAHex(b.subarray(n.ini, n.fin)));
}

function texto(b: Uint8Array, n: Nodo): string {
  return new TextDecoder("utf-8").decode(b.subarray(n.ini, n.fin));
}

/** GeneralizedTime «AAAAMMDDhhmmss[.f…]Z» → ISO 8601 en UTC. */
export function fechaGeneralizadaAIso(valor: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:[.,](\d{1,9}))?Z$/.exec(valor);
  if (!m) throw new Error(`Hora del sello no válida: ${valor}`);
  const ms = m[7] ? Number(`0.${m[7]}`) * 1000 : 0;
  const d = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Math.floor(ms)),
  );
  if (Number.isNaN(d.getTime())) throw new Error(`Hora del sello no válida: ${valor}`);
  return d.toISOString();
}

/** Nombre legible de la TSA (CN, si no O) del campo tsa [0] GeneralName. */
function nombreTsa(b: Uint8Array, n: Nodo): string | null {
  try {
    const general = hijos(b, n)[0];
    if (!general || general.tag !== 0xa4) return null; // directoryName
    const nombre = exigir(hijos(b, general)[0], 0x30, "nombre de la TSA");
    const valores = new Map<string, string>();
    for (const rdn of hijos(b, nombre)) {
      for (const atv of hijos(b, rdn)) {
        const [tipo, valor] = hijos(b, atv);
        if (tipo?.tag === 0x06 && valor) valores.set(oidTexto(b, tipo), texto(b, valor));
      }
    }
    return valores.get(OID_CN) ?? valores.get(OID_O) ?? null;
  } catch {
    return null;
  }
}

export interface InfoSello {
  politica: string;
  algoritmo: string;
  /** Huella sellada (hex). */
  huella: string;
  /** Número de serie del sello (hex, sin ceros a la izquierda). */
  numeroSerie: string;
  /** Hora del sello (genTime) en ISO UTC. */
  fechaIso: string;
  nonce: string | null;
  tsa: string | null;
}

export type RespuestaTsa =
  | { concedido: true; estado: number; info: InfoSello }
  | { concedido: false; estado: number; detalle: string | null };

const ESTADOS_PKI: Record<number, string> = {
  0: "concedido",
  1: "concedido con cambios",
  2: "rechazado",
  3: "en espera",
  4: "aviso de revocación",
  5: "notificación de revocación",
};

/** Lee un TimeStampResp (RFC 3161 §2.4.2) en DER. Lanza si no tiene forma de sello. */
export function leerRespuestaTsa(bytes: Uint8Array): RespuestaTsa {
  const raiz = exigir(leerNodo(bytes, 0), 0x30, "TimeStampResp");
  if (raiz.fin !== bytes.length) throw new Error("Respuesta de sello no válida (bytes sobrantes)");
  const [statusInfo, token] = hijos(bytes, raiz);
  const st = hijos(bytes, exigir(statusInfo, 0x30, "PKIStatusInfo"));
  const estado = parseInt(enteroHex(bytes, exigir(st[0], 0x02, "status")), 16);
  if (estado !== 0 && estado !== 1) {
    let detalle: string | null = ESTADOS_PKI[estado] ?? `estado ${estado}`;
    const textos = st[1]?.tag === 0x30 ? hijos(bytes, st[1]).map((t) => texto(bytes, t)) : [];
    if (textos.length) detalle = `${detalle}: ${textos.join(" ")}`;
    return { concedido: false, estado, detalle };
  }

  // timeStampToken = ContentInfo { signedData, [0] SignedData }
  const ci = hijos(bytes, exigir(token, 0x30, "timeStampToken"));
  if (oidTexto(bytes, exigir(ci[0], 0x06, "contentType")) !== OID_SIGNED_DATA) {
    throw new Error("Respuesta de sello no válida (no es SignedData)");
  }
  const signedData = exigir(hijos(bytes, exigir(ci[1], 0xa0, "content"))[0], 0x30, "SignedData");
  // SignedData { version, digestAlgorithms SET, encapContentInfo, … }
  const encap = hijos(bytes, exigir(hijos(bytes, signedData)[2], 0x30, "encapContentInfo"));
  if (oidTexto(bytes, exigir(encap[0], 0x06, "eContentType")) !== OID_TST_INFO) {
    throw new Error("Respuesta de sello no válida (no es TSTInfo)");
  }
  const octetos = exigir(hijos(bytes, exigir(encap[1], 0xa0, "eContent"))[0], 0x04, "eContent");
  const tstBytes = bytes.subarray(octetos.ini, octetos.fin);

  // TSTInfo { version, policy, messageImprint, serialNumber, genTime, accuracy?, ordering?, nonce?, tsa? [0], extensions? [1] }
  const tst = exigir(leerNodo(tstBytes, 0), 0x30, "TSTInfo");
  const c = hijos(tstBytes, tst);
  exigir(c[0], 0x02, "version");
  const politica = oidTexto(tstBytes, exigir(c[1], 0x06, "policy"));
  const imprint = hijos(tstBytes, exigir(c[2], 0x30, "messageImprint"));
  const algId = hijos(tstBytes, exigir(imprint[0], 0x30, "hashAlgorithm"));
  const algoritmo = oidTexto(tstBytes, exigir(algId[0], 0x06, "algorithm"));
  const huellaNodo = exigir(imprint[1], 0x04, "hashedMessage");
  const numeroSerie = enteroHex(tstBytes, exigir(c[3], 0x02, "serialNumber"));
  const fechaIso = fechaGeneralizadaAIso(texto(tstBytes, exigir(c[4], 0x18, "genTime")));

  let nonce: string | null = null;
  let tsa: string | null = null;
  for (const n of c.slice(5)) {
    if (n.tag === 0x02) nonce = enteroHex(tstBytes, n);
    else if (n.tag === 0xa0) tsa = nombreTsa(tstBytes, n);
  }
  return {
    concedido: true,
    estado,
    info: {
      politica,
      algoritmo: algoritmo === OID_SHA256 ? "sha256" : algoritmo,
      huella: bytesAHex(tstBytes.subarray(huellaNodo.ini, huellaNodo.fin)),
      numeroSerie,
      fechaIso,
      nonce,
      tsa,
    },
  };
}

/** El sello es sobre nuestra huella, con SHA-256 y con nuestro nonce. */
export function comprobarSello(
  r: RespuestaTsa,
  huellaEsperada: string,
  nonceEsperadoHex: string | null,
): { ok: true; info: InfoSello } | { ok: false; error: string } {
  if (!r.concedido) return { ok: false, error: `La TSA no concedió el sello (${r.detalle ?? r.estado})` };
  if (r.info.algoritmo !== "sha256") return { ok: false, error: `Algoritmo inesperado: ${r.info.algoritmo}` };
  if (r.info.huella !== huellaEsperada.toLowerCase()) return { ok: false, error: "El sello no corresponde a la huella enviada" };
  if (nonceEsperadoHex != null && (r.info.nonce == null || hexEntero(r.info.nonce) !== hexEntero(nonceEsperadoHex))) {
    return { ok: false, error: "El nonce del sello no coincide (posible respuesta reutilizada)" };
  }
  return { ok: true, info: r.info };
}

export type ResultadoPeticionTsa =
  | { ok: true; tsr: Uint8Array; info: InfoSello }
  | { ok: false; error: string; tiempoAgotado?: boolean };

/**
 * Pide el sello a la TSA. Nunca lanza: devuelve el error para anotarlo y
 * reintentarlo. `fetchImpl` y `nonce` se inyectan en los tests.
 */
export async function pedirSelloTiempo(
  huellaHex: string,
  opts?: { url?: string; timeoutMs?: number; fetchImpl?: typeof fetch; nonce?: Uint8Array },
): Promise<ResultadoPeticionTsa> {
  const huella = normalizarHuellaHex(huellaHex);
  if (!huella) return { ok: false, error: "Huella no válida" };
  const nonce = opts?.nonce ?? crypto.randomBytes(8);
  const nonceHex = bytesAHex(nonce);
  const peticion = crearPeticionTsa(huella, nonce);
  const ctrl = new AbortController();
  const timeoutMs = opts?.timeoutMs ?? TSA_TIMEOUT_MS;
  const temporizador = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await (opts?.fetchImpl ?? fetch)(opts?.url ?? TSA_POR_DEFECTO.url, {
      method: "POST",
      headers: { "Content-Type": "application/timestamp-query", Accept: "application/timestamp-reply" },
      body: Buffer.from(peticion),
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: `La TSA respondió HTTP ${res.status}` };
    const tsr = new Uint8Array(await res.arrayBuffer());
    if (tsr.length === 0) return { ok: false, error: "La TSA devolvió una respuesta vacía" };
    if (tsr.length > TSA_MAX_BYTES) return { ok: false, error: "Respuesta de la TSA demasiado grande" };
    const comprobado = comprobarSello(leerRespuestaTsa(tsr), huella, nonceHex);
    if (!comprobado.ok) return { ok: false, error: comprobado.error };
    return { ok: true, tsr, info: comprobado.info };
  } catch (e) {
    if (ctrl.signal.aborted) return { ok: false, error: `La TSA no respondió en ${Math.round(timeoutMs / 1000)} s`, tiempoAgotado: true };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(temporizador);
  }
}
