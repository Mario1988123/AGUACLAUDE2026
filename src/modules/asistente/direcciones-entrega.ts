/**
 * Fase 14 «Varias direcciones» del asistente AS (secciones 5.6 y 17.2 de
 * docs/DISENO_ASISTENTE_VENTA_MOVIL.md). Lógica pura, sin BD.
 *
 * Todo esto solo se usa con el interruptor `multi_direccion` encendido
 * (ajustes.ts) y el cliente con dos o más direcciones de entrega. Con el
 * interruptor apagado las líneas no llevan la clave `installation_address_id`
 * y nada de lo que se ve o se envía cambia.
 */

import type { AddressKind } from "@/modules/addresses/schemas";
import { heredarDireccionDelPrincipal } from "@/modules/proposals/direccion-lineas";

/** Dirección del cliente que puede recibir equipos. */
export type DireccionEntrega = {
  id: string;
  /** Texto corto: etiqueta o tipo + calle, número y población. */
  texto: string;
  principal: boolean;
};

/** Lo mínimo de `addresses` que hace falta para la lista. */
export type FilaDireccionEntrega = {
  id: string;
  kind: AddressKind;
  label: string | null;
  is_primary: boolean;
  street: string | null;
  street_number: string | null;
  city: string | null;
};

const TIPO: Partial<Record<AddressKind, string>> = {
  home: "Particular",
  office: "Oficina",
  fiscal: "Fiscal",
  other: "Otra",
};

function textoDe(d: FilaDireccionEntrega): string {
  const via = [d.street, d.street_number].filter(Boolean).join(", ");
  const nombre = d.label?.trim() || TIPO[d.kind] || "Dirección";
  return [nombre, [via, d.city].filter(Boolean).join(" · ")].filter(Boolean).join(" — ");
}

/**
 * Direcciones de entrega: la principal primero (la marcada o, si no hay, la
 * más antigua: la misma regla única que la instalación clásica y el reparto,
 * `ordenarDirecciones` en installations/direccion-instalacion.ts; auditoría
 * 2026-12-03 M4) y después las demás. La fiscal aparte no recibe equipos y no
 * sale. `filas` llega ordenada de más reciente a más antigua.
 */
export function direccionesEntrega(filas: FilaDireccionEntrega[]): DireccionEntrega[] {
  const principal = filas.find((d) => d.is_primary) ?? filas[filas.length - 1] ?? null;
  if (!principal) return [];
  const resto = filas.filter((d) => d.id !== principal.id && d.kind !== "fiscal");
  return [
    { id: principal.id, texto: textoDe(principal), principal: true },
    ...resto.map((d) => ({ id: d.id, texto: textoDe(d), principal: false })),
  ];
}

/** ¿Se pregunta «Se instala en»? Solo con el interruptor y dos o más direcciones. */
export function eligeDireccion(multiDireccion: boolean, direcciones: DireccionEntrega[]): boolean {
  return multiDireccion && direcciones.length >= 2;
}

/**
 * Valor que se guarda al elegir una dirección: la principal (o nada) → null,
 * como siempre; otra → su id.
 */
export function valorDireccion(id: string | null | undefined, direcciones: DireccionEntrega[]): string | null {
  if (!id) return null;
  const d = direcciones.find((x) => x.id === id);
  if (!d || d.principal) return null;
  return d.id;
}

type LineaDir = { parent_index?: number | null; installation_address_id?: string | null };

/** Cambia la dirección de una línea (y la de los extras de su pack, que la heredan). */
export function cambiarDireccionLinea<T extends LineaDir>(
  lineas: T[],
  i: number,
  id: string | null,
  direcciones: DireccionEntrega[],
): T[] {
  const valor = valorDireccion(id, direcciones);
  const nuevas = lineas.map((l, idx) => (idx === i ? { ...l, installation_address_id: valor } : l));
  return heredarDireccionDelPrincipal(nuevas);
}

/**
 * Líneas para guardar la propuesta: quita la clave a las que van a la
 * principal (null) para que el insert no la lleve, y con el interruptor
 * apagado la quita siempre.
 */
export function lineasParaGuardar<T extends LineaDir>(lineas: T[], multiDireccion: boolean): T[] {
  return lineas.map((l) => {
    if (!("installation_address_id" in l)) return l;
    if (multiDireccion && l.installation_address_id) return l;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { installation_address_id, ...resto } = l;
    return resto as T;
  });
}

/** Clave de agrupación: "" = la principal. */
function claveDir(l: LineaDir, direcciones: DireccionEntrega[]): string {
  return valorDireccion(l.installation_address_id ?? null, direcciones) ?? "";
}

/** Cuántas direcciones distintas reciben equipos (la principal cuenta como una). */
export function direccionesUsadas(lineas: LineaDir[], direcciones: DireccionEntrega[]): number {
  return new Set(lineas.map((l) => claveDir(l, direcciones))).size;
}

export type GrupoDireccion<T> = { direccion: DireccionEntrega | null; lineas: Array<{ linea: T; indice: number }> };

/** Líneas agrupadas por dirección para el resumen: la principal primero. */
export function gruposPorDireccion<T extends LineaDir>(
  lineas: T[],
  direcciones: DireccionEntrega[],
): Array<GrupoDireccion<T>> {
  const principal = direcciones.find((d) => d.principal) ?? null;
  const orden = ["", ...direcciones.filter((d) => !d.principal).map((d) => d.id)];
  const grupos = new Map<string, GrupoDireccion<T>>();
  lineas.forEach((linea, indice) => {
    const k = claveDir(linea, direcciones);
    const g = grupos.get(k) ?? {
      direccion: k === "" ? principal : (direcciones.find((d) => d.id === k) ?? null),
      lineas: [],
    };
    g.lineas.push({ linea, indice });
    grupos.set(k, g);
  });
  return orden.filter((k) => grupos.has(k)).map((k) => grupos.get(k)!);
}

// ── 17.2: cómo se instala ───────────────────────────────────────────────

export type ModoInstalacion = "por_direccion" | "una_sola";
export type RepartoInstalacion = { modo: ModoInstalacion };

/** [decide] Por defecto, lo que hace hoy el CRM: una sola instalación. */
export const REPARTO_POR_DEFECTO: RepartoInstalacion = { modo: "una_sola" };

export const TEXTO_MODO: Record<ModoInstalacion, { titulo: string; detalle: string }> = {
  por_direccion: { titulo: "Una instalación por dirección", detalle: "Cada dirección con su cita y su técnico." },
  una_sola: { titulo: "Una sola instalación", detalle: "El técnico lo instala todo en la misma visita." },
};

/** ¿Hay que preguntar 17.2? Con el interruptor y equipos en dos o más direcciones. */
export function pideReparto(multiDireccion: boolean, lineas: LineaDir[], direcciones: DireccionEntrega[]): boolean {
  return multiDireccion && direcciones.length >= 2 && direccionesUsadas(lineas, direcciones) >= 2;
}

/** Valor de `contracts.reparto_instalacion` para la elección de pantalla. */
export function valorRepartoContrato(r: RepartoInstalacion): "una" | "por_direccion" {
  return r.modo === "por_direccion" ? "por_direccion" : "una";
}

/** Elección de pantalla desde `contracts.reparto_instalacion` (nulo o raro = una sola). */
export function repartoDesdeContrato(v: unknown): RepartoInstalacion {
  return v === "por_direccion" ? { modo: "por_direccion" } : REPARTO_POR_DEFECTO;
}

/**
 * Cómo se cobra lo que se cobra al instalar (respuesta de Mario 2026-12-02):
 * no se elige aquí; lo elige el técnico en cada instalación.
 */
export const TEXTO_COBRO_AL_INSTALAR =
  "Lo que se cobra al instalar: en cada instalación el técnico elige si cobra solo lo de esos equipos o todo lo pendiente; en la última se cobra lo que quede.";
