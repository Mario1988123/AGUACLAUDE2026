/**
 * Parte de RETIRADA en el armazón del parte nuevo (fase 9 de
 * docs/DISENO_INSTALACIONES_MOVIL.md, sección 5.12).
 *
 * COPIA de las reglas de `UninstallWizard`
 * (src/modules/installations/uninstall-wizard.tsx): empezar pide fecha, las
 * fotos piden al menos una, la firma pide nombre y trazo, cerrar pide firma
 * y almacén de destino, y las notas de cierre se escriben IGUAL (`notesFinal`).
 * `retirada-paridad.test.ts` evalúa esas expresiones del clásico tal cual y
 * falla si dejan de dar lo mismo.
 *
 * Diferencias deliberadas (regla «No dar un paso por hecho si nadie lo ha
 * contestado», como B7 en la instalación): el clásico arranca con el equipo
 * «Operativo» y sin desperfecto marcados; aquí hay que contestar las dos
 * cosas. Y la firma se guarda al firmar (Guardar por tramos), no al cerrar.
 *
 * Funciones puras: sin BD, sin React.
 */

import type { FaltaItem, PasoAsistente } from "@/modules/asistente/tipos";
import type { BorradorRetirada, EstadoEquipoRetirada } from "./borrador";
import { tieneFirma, type DatosEstadoParte } from "./estado";

export const PASOS_RETIRADA: PasoAsistente[] = [
  { id: 1, etiqueta: "Llegada" },
  { id: 2, etiqueta: "Estado del equipo" },
  { id: 3, etiqueta: "Fotos" },
  { id: 4, etiqueta: "Firma" },
  { id: 5, etiqueta: "Descarga y cierre" },
];

/** Las tres opciones del clásico, con su valor de siempre (va a las notas). */
export const ESTADOS_EQUIPO: Array<{ valor: EstadoEquipoRetirada; texto: string }> = [
  { valor: "operative", texto: "Operativo" },
  { valor: "damaged", texto: "Dañado" },
  { valor: "needs_review", texto: "Para revisar" },
];

export function textoEstadoEquipo(v: string | null | undefined): string | null {
  return ESTADOS_EQUIPO.find((e) => e.valor === v)?.texto ?? null;
}

export type DatosEstadoRetirada = {
  status: string;
  fotos: DatosEstadoParte["fotos"];
  firmas: DatosEstadoParte["firmas"];
  /** Lo del borrador local (no llega al servidor hasta el cierre). */
  borrador: BorradorRetirada;
};

export type HechosRetirada = {
  llegada: boolean;
  estado: boolean;
  fotos: boolean;
  firma: boolean;
  destino: boolean;
};

const INICIADO = new Set(["in_progress", "paused", "completed"]);

/** Clásico: `disabled={photos.length === 0}` en el paso de fotos. */
export function fotosRetiradaHechas(fotos: DatosEstadoParte["fotos"]): boolean {
  return fotos.length > 0;
}

/** Clásico: `disabled={!signatureData || !signerName.trim()}` en el paso de firma. */
export function firmaRetiradaCompleta(nombre: string, firma: string | null): boolean {
  return !!firma && !!nombre.trim();
}

export function hechosRetirada(d: DatosEstadoRetirada): HechosRetirada {
  return {
    llegada: INICIADO.has(d.status),
    estado: d.borrador.estado !== null && d.borrador.desperfecto !== null,
    fotos: fotosRetiradaHechas(d.fotos),
    firma: tieneFirma(d.firmas, "final"),
    destino: !!d.borrador.destino,
  };
}

export function pasosHechosRetirada(d: DatosEstadoRetirada): Set<number> {
  const h = hechosRetirada(d);
  const s = new Set<number>();
  if (h.llegada) s.add(1);
  if (h.estado) s.add(2);
  if (h.fotos) s.add(3);
  if (h.firma) s.add(4);
  return s;
}

/**
 * Dónde se retoma (primer paso sin hacer) y hasta dónde se puede ir. Todos
 * los pasos frenan: en el clásico tampoco se puede saltar ninguno.
 */
export function pasoDeRetirada(d: DatosEstadoRetirada): { paso: number; alcanzable: number } {
  const h = hechosRetirada(d);
  let paso = 5;
  if (!h.llegada) paso = 1;
  else if (!h.estado) paso = 2;
  else if (!h.fotos) paso = 3;
  else if (!h.firma) paso = 4;
  return { paso, alcanzable: paso };
}

/** «Qué falta» de la retirada, en el orden de los pasos. */
export function queFaltaRetirada(d: DatosEstadoRetirada): FaltaItem[] {
  const h = hechosRetirada(d);
  const b = d.borrador;
  return [
    { clave: "llegada", texto: "Empezar la retirada", hecho: h.llegada },
    { clave: "estado", texto: "Estado del equipo", hecho: b.estado !== null },
    { clave: "desperfecto", texto: "Desperfectos del cliente", hecho: b.desperfecto !== null },
    { clave: "fotos", texto: "Al menos una foto", hecho: h.fotos },
    { clave: "firma", texto: "Firma del cliente", hecho: h.firma },
    { clave: "destino", texto: "Almacén de descarga", hecho: h.destino },
  ];
}

/**
 * Notas del cierre, EXACTAMENTE como `notesFinal` del clásico (mismo texto,
 * mismo orden, sin recortar). Se añaden debajo de las de la orden
 * (`notasAlCerrar`), así que la oficina ve estado, desperfecto y destino.
 */
export function notasCierreRetirada(v: {
  estado: string;
  desperfecto: boolean;
  desperfectoTexto: string;
  notas: string;
  destino: string;
}): string {
  return [
    `[RETIRADA] Estado equipo: ${v.estado}`,
    v.desperfecto ? `Desperfecto del cliente: ${v.desperfectoTexto || "sin detalle"}` : null,
    v.notas ? `Notas: ${v.notas}` : null,
    `Destino: warehouse ${v.destino}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Lo que el cierre del parte (clásico o nuevo) dejó escrito en las notas. */
export function leerNotasCierreRetirada(notas: string | null | undefined): {
  estado: string | null;
  desperfecto: string | null;
  destinoAnotado: string | null;
} {
  const t = notas ?? "";
  const estado = /\[RETIRADA\] Estado equipo: (\S+)/.exec(t)?.[1] ?? null;
  const desperfecto = /^Desperfecto del cliente: (.*)$/m.exec(t)?.[1] ?? null;
  const destino = /Destino: warehouse ([0-9a-f-]{36})/i.exec(t)?.[1]?.toLowerCase() ?? null;
  return { estado, desperfecto, destinoAnotado: destino };
}

const ETIQUETAS_DESTINO: Array<[string, string]> = [
  ["[PERDIDA]", "perdido"],
  ["[ROTA]", "roto"],
  ["[ROBADA]", "robado"],
  ["[NO ES NUESTRO]", "no es nuestro"],
];

/**
 * Equipos de la orden, leídos de las líneas «  - Nombre (S/N x) #uuid» que
 * escribe `crearOrdenRetirada` (retirada-nucleo.ts). Sin el #uuid; la marca
 * de destino ([PERDIDA]…) pasa a palabra.
 */
export function equiposDeNotasRetirada(notas: string | null | undefined): Array<{ nombre: string; marca: string | null }> {
  const out: Array<{ nombre: string; marca: string | null }> = [];
  for (const linea of (notas ?? "").split("\n")) {
    const m = /^\s+- (.+?)\s*#[0-9a-f-]{36}\s*$/i.exec(linea);
    if (!m) continue;
    let nombre = m[1]!;
    let marca: string | null = null;
    for (const [tag, texto] of ETIQUETAS_DESTINO) {
      if (nombre.includes(tag)) {
        nombre = nombre.replace(tag, "").trim();
        marca = texto;
      }
    }
    out.push({ nombre, marca });
  }
  return out;
}

/** Frase de la firma del cliente (la declaración del clásico, en primera persona). */
export function fraseRetirada(equipos: number, estado: string | null, direccion: string | null): string {
  const cuantos = equipos === 1 ? "del equipo" : equipos > 1 ? `de ${equipos} equipos` : "del equipo";
  const en = direccion ? ` en ${direccion}` : "";
  const como = estado ? `, en estado «${estado.toLowerCase()}»` : "";
  return `Conforme con la retirada ${cuantos}${en}${como}, sin reclamación posterior.`;
}
