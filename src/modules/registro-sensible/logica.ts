/**
 * Registro de acciones sensibles (investigación 2026-12-03, G6). Lógica pura.
 *
 * Qué se registra: exportaciones de datos (CSV, RGPD, correo, comisiones),
 * IBAN completo revelado y «Entrar como». Nunca el dato en sí: solo quién,
 * cuándo, empresa, IP y una descripción mínima (entidad, filas, id).
 */

export const ACCIONES_SENSIBLES = [
  "exportacion_csv",
  "exportacion_rgpd",
  "exportacion_correo",
  "exportacion_comisiones",
  "iban_revelado",
  "entrar_como",
] as const;

export type AccionSensible = (typeof ACCIONES_SENSIBLES)[number];

export const ETIQUETA_ACCION: Record<AccionSensible, string> = {
  exportacion_csv: "Exportación CSV",
  exportacion_rgpd: "Exportación RGPD de un cliente",
  exportacion_correo: "Exportación del historial de correo",
  exportacion_comisiones: "Exportación de comisiones",
  iban_revelado: "IBAN completo visto",
  entrar_como: "Entrar como (soporte)",
};

/**
 * Acciones que solo ve el superadmin (Mario 2026-12-04): las entradas de
 * soporte «Entrar como» no salen en el registro del admin de empresa, solo en
 * /superadmin/registro-sensible.
 */
export const ACCIONES_SOLO_SUPERADMIN: readonly AccionSensible[] = ["entrar_como"];

/** Acciones que puede ver (y filtrar) quien mira el registro. */
export function accionesVisibles(esSuperadmin: boolean): AccionSensible[] {
  return ACCIONES_SENSIBLES.filter((a) => esSuperadmin || !ACCIONES_SOLO_SUPERADMIN.includes(a));
}

export function esAccionSensible(v: unknown): v is AccionSensible {
  return typeof v === "string" && (ACCIONES_SENSIBLES as readonly string[]).includes(v);
}

/**
 * IP del cliente a partir de las cabeceras del proxy. En Vercel,
 * `x-forwarded-for` trae la IP real primero («cliente, proxy1, proxy2»).
 * Se queda con la primera, quita el puerto de una IPv4 y descarta lo que no
 * parezca una IP (no se guarda texto arbitrario de una cabecera).
 */
export function ipDeCabeceras(xForwardedFor: string | null | undefined, xRealIp?: string | null): string | null {
  const candidata = (xForwardedFor ?? "").split(",")[0]?.trim() || (xRealIp ?? "").trim();
  if (!candidata) return null;
  let ip = candidata;
  // IPv4 con puerto («1.2.3.4:5678»).
  const v4Puerto = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (v4Puerto) ip = v4Puerto[1]!;
  // IPv6 entre corchetes con o sin puerto («[::1]:80»).
  const v6Corchetes = /^\[([0-9a-fA-F:.]+)\](?::\d+)?$/.exec(ip);
  if (v6Corchetes) ip = v6Corchetes[1]!;
  const esV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip) && ip.split(".").every((n) => Number(n) <= 255);
  const esV6 = /^[0-9a-fA-F:.]+$/.test(ip) && ip.includes(":") && ip.length <= 45;
  return esV4 || esV6 ? ip : null;
}

/** Detalle sin datos sensibles: solo claves conocidas y valores cortos. */
export function detalleSeguro(detalle: Record<string, unknown> | null | undefined): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!detalle) return out;
  for (const [k, v] of Object.entries(detalle).slice(0, 12)) {
    if (!/^[a-z_]{1,40}$/.test(k)) continue;
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 120);
  }
  return out;
}

/** Texto legible del detalle para la tabla de consulta. */
export function describirDetalle(accion: string, detalle: Record<string, unknown> | null | undefined): string {
  const d = detalle ?? {};
  const txt = (k: string) => (typeof d[k] === "string" || typeof d[k] === "number" ? String(d[k]) : "");
  switch (accion) {
    case "exportacion_csv":
      return [txt("entidad") && `Datos: ${txt("entidad")}`, txt("filas") && `${txt("filas")} filas`].filter(Boolean).join(" · ");
    case "exportacion_rgpd":
      return txt("cliente") ? `Cliente: ${txt("cliente")}` : "";
    case "exportacion_correo":
      return txt("filas") ? `${txt("filas")} correos` : "";
    case "exportacion_comisiones":
      return [txt("formato").toUpperCase(), txt("ciclo") && `ciclo ${txt("ciclo")}`].filter(Boolean).join(" · ");
    case "iban_revelado":
      return [
        txt("cliente") && `Cliente: ${txt("cliente")}`,
        txt("lead") && `Lead: ${txt("lead")}`,
        txt("iban_final") && `cuenta …${txt("iban_final")}`,
      ]
        .filter(Boolean)
        .join(" · ");
    case "entrar_como":
      return txt("destino") ? `Como: ${txt("destino")}` : "";
    default:
      return "";
  }
}

/** Filas de datos de un CSV (líneas no vacías menos la cabecera). Aproximado si hay saltos dentro de comillas. */
export function contarFilasCsv(csv: string): number {
  return Math.max(0, csv.split(/\r?\n/).filter((l) => l.trim()).length - 1);
}
