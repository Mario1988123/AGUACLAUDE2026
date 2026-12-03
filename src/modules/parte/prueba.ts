/**
 * Instalación de una PRUEBA GRATUITA en el armazón del parte nuevo (fase 11
 * de docs/DISENO_INSTALACIONES_MOVIL.md, sección 5.12).
 *
 * COPIA de las reglas de `SignAndInstallButton`
 * (src/modules/free-trials/sign-install-modal.tsx): el firmante necesita
 * nombre, el cliente tiene que firmar y al final hacen falta las dos firmas
 * para `signAndInstallFreeTrialSafeAction`. `prueba-paridad.test.ts` evalúa
 * esas expresiones del clásico tal cual.
 *
 * El clásico no guarda nada hasta el último botón (una sola acción). Aquí
 * tampoco: tipo, firmante y firma del cliente van al borrador local para que
 * una recarga no obligue a repetirlos. El clásico no toma GPS ni empieza
 * nada al llegar, así que la llegada es solo de lectura.
 *
 * Diferencia deliberada: el clásico arranca con «provisional» marcada; aquí
 * hay que elegir (No dar un paso por hecho si nadie lo ha contestado).
 *
 * Funciones puras: sin BD, sin React.
 */

import type { FaltaItem, PasoAsistente } from "@/modules/asistente/tipos";
import type { BorradorPrueba } from "./borrador";

export const PASOS_PRUEBA: PasoAsistente[] = [
  { id: 1, etiqueta: "Llegada" },
  { id: 2, etiqueta: "Equipos" },
  { id: 3, etiqueta: "Firma" },
  { id: 4, etiqueta: "Cierre" },
];

/** Clásico, paso 3 → 4: `if (!signerName.trim())`. */
export function firmanteValido(nombre: string): boolean {
  return !!nombre.trim();
}

/** Clásico, paso 4 → 5 y envío: hay firma del cliente (y del técnico al final). */
export function firmasCompletas(cliente: string | null, tecnico: string | null): boolean {
  return !!cliente && !!tecnico;
}

export type HechosPrueba = { tipo: boolean; firma: boolean };

export function hechosPrueba(b: BorradorPrueba): HechosPrueba {
  return { tipo: b.provisional !== null, firma: firmanteValido(b.firmante) && !!b.firmaCliente };
}

/**
 * Dónde se retoma y hasta dónde se puede ir. La llegada no tiene nada que
 * guardar: sin nada contestado se empieza en ella.
 */
export function pasoDePrueba(b: BorradorPrueba): { paso: number; alcanzable: number } {
  const h = hechosPrueba(b);
  if (!h.tipo) return { paso: 1, alcanzable: 2 };
  if (!h.firma) return { paso: 3, alcanzable: 3 };
  return { paso: 4, alcanzable: 4 };
}

export function pasosHechosPrueba(b: BorradorPrueba): Set<number> {
  const h = hechosPrueba(b);
  const s = new Set<number>();
  if (h.tipo) {
    s.add(1);
    s.add(2);
  }
  if (h.firma) s.add(3);
  return s;
}

export function queFaltaPrueba(b: BorradorPrueba, firmaTecnico: boolean): FaltaItem[] {
  const h = hechosPrueba(b);
  return [
    { clave: "tipo", texto: "Provisional o definitiva", hecho: h.tipo },
    { clave: "firma", texto: "Firma del cliente", hecho: h.firma },
    { clave: "tecnico", texto: "Tu firma", hecho: firmaTecnico },
  ];
}

/** Frase de la firma del cliente (la del clásico, en primera persona). */
export function frasePrueba(equipos: number, dias: number | null): string {
  const que = equipos > 1 ? `los ${equipos} equipos` : "el equipo";
  const plazo = dias ? ` para ${equipos > 1 ? "probarlos" : "probarlo"} ${dias} días` : "";
  return `Recibo ${que} en depósito${plazo} y acepto las condiciones del albarán.`;
}

/**
 * Línea «de dónde sale» de cada equipo (Regla de lo que Sale), con la regla
 * de `descontarStockPrueba` (I3): la furgoneta del instalador asignado y, lo
 * que no llegue, el almacén principal (`respaldo`); sin furgoneta, el
 * principal. Lo que nadie cubra no bloquea: se avisa a la oficina.
 */
export function lineaOrigenPrueba(o: {
  almacen: { nombre: string; esLaMia: boolean } | null;
  hay: number;
  necesita: number;
  respaldo?: { nombre: string; hay: number } | null;
}): { texto: string; falta: boolean } {
  const AVISO = "se avisará a la oficina para cuadrar el stock.";
  if (!o.almacen) return { texto: `No hay almacén del que descontarlo: ${AVISO}`, falta: true };
  const donde = o.almacen.esLaMia ? "tu furgoneta" : o.almacen.nombre;
  if (o.hay >= o.necesita) return { texto: `Sale de ${donde} · quedan ${o.hay}`, falta: false };
  const r = o.respaldo;
  if (r && o.hay + r.hay >= o.necesita) {
    return o.hay === 0
      ? { texto: `En ${donde} no queda ninguno: sale de ${r.nombre} · quedan ${r.hay}`, falta: false }
      : { texto: `Sale de ${donde} y el resto de ${r.nombre}`, falta: false };
  }
  if (o.hay === 0 && !(r && r.hay > 0)) return { texto: `En ${donde} no queda ninguno: ${AVISO}`, falta: true };
  const total = o.hay + (r?.hay ?? 0);
  return { texto: `Solo ${total === 1 ? "queda 1" : `quedan ${total}`}: se descuenta lo que haya y ${AVISO}`, falta: true };
}
