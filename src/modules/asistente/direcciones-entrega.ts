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
 * más reciente: mismo criterio que el paso 1 y la pre-firma) y después las
 * demás. La fiscal aparte no recibe equipos y no sale. `filas` llega ordenada
 * de más reciente a más antigua.
 */
export function direccionesEntrega(filas: FilaDireccionEntrega[]): DireccionEntrega[] {
  const principal = filas.find((d) => d.is_primary) ?? filas[0] ?? null;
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

// ── 17.2: cómo se instala y cómo se cobra lo que se cobra al instalar ──────

export type ModoInstalacion = "por_direccion" | "una_sola";
export type CobroAlInstalar = "primera" | "repartido";
export type RepartoInstalacion = { modo: ModoInstalacion; cobro: CobroAlInstalar };

/** [decide] Por defecto, lo que hace hoy el CRM: una sola instalación, todo en la primera. */
export const REPARTO_POR_DEFECTO: RepartoInstalacion = { modo: "una_sola", cobro: "primera" };

export const TEXTO_MODO: Record<ModoInstalacion, { titulo: string; detalle: string }> = {
  por_direccion: { titulo: "Una instalación por dirección", detalle: "Cada dirección con su cita y su técnico." },
  una_sola: { titulo: "Una sola instalación", detalle: "El técnico lo instala todo en la misma visita." },
};

export const TEXTO_COBRO: Record<CobroAlInstalar, { titulo: string; detalle: string }> = {
  primera: { titulo: "En la primera instalación", detalle: "Se cobra todo al instalar la primera dirección." },
  repartido: { titulo: "Repartido", detalle: "Cada instalación cobra lo de sus equipos." },
};

/** ¿Hay que preguntar 17.2? Con el interruptor y equipos en dos o más direcciones. */
export function pideReparto(multiDireccion: boolean, lineas: LineaDir[], direcciones: DireccionEntrega[]): boolean {
  return multiDireccion && direcciones.length >= 2 && direccionesUsadas(lineas, direcciones) >= 2;
}

/** «Cómo se cobra» solo tiene sentido con varias instalaciones. */
export function pideCobro(r: RepartoInstalacion): boolean {
  return r.modo === "por_direccion";
}

/**
 * Aviso honesto mientras el servidor no crea varias instalaciones (SIN HACER,
 * ver informe de la fase 14): la elección se enseña pero hoy al firmar se crea
 * UNA instalación con todos los equipos.
 */
export const AVISO_REPARTO_PENDIENTE =
  "Por ahora, al firmar se crea una sola instalación con todos los equipos; cada línea del contrato guarda su dirección.";
