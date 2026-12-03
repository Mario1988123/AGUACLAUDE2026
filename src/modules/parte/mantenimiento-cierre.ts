/**
 * Cierre del mantenimiento en el parte nuevo (fase 10): reglas y entrada de
 * `completeMaintenanceSafeAction`. Funciones puras, sin React ni BD.
 *
 * COPIA de `MaintenanceCompleteForm` (src/modules/maintenance/complete-form.tsx):
 * el cobro según la decisión (`const cobro = …`), las faltas
 * (`faltaAlcance`, `faltaDecision`, `errCobro`), el mensaje que impide
 * cerrar, el `disabled` del botón, el importe al elegir tarifa
 * (`elegirAlcance`) y, sobre todo, el objeto que se envía al cerrar.
 * `mantenimiento-paridad.test.ts` recorta esas expresiones del clásico, las
 * ejecuta con miles de combinaciones y exige el MISMO resultado.
 *
 * Usa las funciones de cobro del clásico (`bloque-cobro.tsx`) sin copiarlas.
 */

import {
  baseACobrar,
  cobroParaEnviar,
  errorCobro,
  hayQueCobrar,
  type ConfigCobroCierre,
  type EstadoCobro,
} from "@/modules/mant-incluido/bloque-cobro";
import { centimosAEuros, totalConIva, type Tarifa } from "@/modules/mant-incluido/logica";
import type { DecisionCierre } from "@/modules/mant-por-maquina/logica";
import type { FaltaItem } from "@/modules/asistente/tipos";
import type { ConfigCierreMant } from "./mantenimiento";

export type RecambioMant = { product_id: string; quantity: number };

/** Lo que el técnico rellena (va al borrador local hasta el cierre). */
export type FormMant = {
  items: RecambioMant[];
  notas: string;
  alcance: Tarifa | null;
  alcanceMotivo: string;
  decision: DecisionCierre | null;
  estadoCobro: EstadoCobro;
};

/** Clásico: `const cobro = decisionCobro ? … : cobroBase`. */
export function cobroElegido(cfg: ConfigCierreMant, decision: DecisionCierre | null): ConfigCobroCierre | null {
  const decisionCobro = cfg.decisionCobro;
  return decisionCobro
    ? decision === "cobrar"
      ? decisionCobro.siSeCobra
      : decision === "garantia"
        ? decisionCobro.siGarantia
        : null
    : cfg.cobro;
}

export type FaltasMant = {
  faltaAlcance: boolean;
  faltaDecision: boolean;
  errCobro: string | null;
};

export function faltasMant(cfg: ConfigCierreMant, f: FormMant): FaltasMant {
  const cobro = cobroElegido(cfg, f.decision);
  return {
    faltaAlcance: cfg.pedirAlcance && !f.alcance,
    faltaDecision: !!cfg.decisionCobro && !f.decision,
    errCobro: errorCobro(cobro, f.alcance, f.estadoCobro),
  };
}

/** Clásico: `disabled={pending || identificacionPendiente || faltaDecision || faltaAlcance || !!errCobro}` sin `pending`. */
export function puedeCerrarMant(cfg: ConfigCierreMant, f: FormMant): boolean {
  const { faltaAlcance, faltaDecision, errCobro } = faltasMant(cfg, f);
  return !(cfg.identificacionPendiente || faltaDecision || faltaAlcance || !!errCobro);
}

/** Clásico: el aviso ámbar encima de «Completar mantenimiento» (null = se puede cerrar). */
export function motivoNoCierre(cfg: ConfigCierreMant, f: FormMant): string | null {
  const { faltaAlcance, faltaDecision, errCobro } = faltasMant(cfg, f);
  if (!(cfg.identificacionPendiente || faltaDecision || faltaAlcance || errCobro)) return null;
  return cfg.identificacionPendiente
    ? "Identifica el equipo para poder cerrar"
    : faltaDecision
      ? "Elige si la visita se cobra o entra en garantía"
      : faltaAlcance
        ? "Elige si cambias solo filtros o filtros + membrana"
        : errCobro;
}

/**
 * Entrada de `completeMaintenanceSafeAction`: EXACTAMENTE el objeto del
 * `submit()` del clásico, con los mismos nombres de variable.
 */
export function entradaCierreMant(maintenanceId: string, cfg: ConfigCierreMant, f: FormMant) {
  const pedirAlcance = cfg.pedirAlcance;
  const decisionCobro = cfg.decisionCobro;
  const cobro = cobroElegido(cfg, f.decision);
  const { notas: notes, items, alcance, alcanceMotivo, estadoCobro, decision } = f;
  return {
    id: maintenanceId,
    notes: notes || undefined,
    replaced_items: items,
    ...(pedirAlcance
      ? { alcance, alcance_motivo: alcanceMotivo.trim() || null }
      : cobro && alcance
        ? { alcance }
        : {}),
    ...(hayQueCobrar(cobro, alcance) ? { cobro: cobroParaEnviar(estadoCobro) } : {}),
    ...(decisionCobro && decision ? { decision_cobro: decision } : {}),
  };
}

/**
 * Clásico `elegirAlcance` + `BloqueCobro.elegirTarifa`: al elegir tarifa (o
 * alcance de ósmosis) el importe se rellena con el total con IVA (editable).
 */
export function cobroTrasTarifa(cobro: ConfigCobroCierre | null, v: Tarifa, st: EstadoCobro): EstadoCobro {
  if (cobro) {
    const b = baseACobrar(cobro, v);
    if (b != null) return { ...st, importe: centimosAEuros(totalConIva(b, cobro.iva)) };
  }
  return st;
}

/** `BloqueCobro`: «Cobrado» / «No cobrado» rellenan el importe si estaba vacío. */
export function cobroTrasCobrado(cobro: ConfigCobroCierre, tarifa: Tarifa | null, st: EstadoCobro, v: boolean): EstadoCobro {
  const base = baseACobrar(cobro, tarifa);
  const total = base != null ? totalConIva(base, cobro.iva) : null;
  return { ...st, cobrado: v, importe: st.importe || (total != null ? centimosAEuros(total) : "") };
}

// ---------------------------------------------------------------------------
// Pasos (presentación): qué está hecho y adónde se retoma
// ---------------------------------------------------------------------------

export type EstadoMant = {
  status: string;
  cfg: ConfigCierreMant;
  form: FormMant;
  /** El técnico ha pasado por el paso (Siguiente): nada se da por hecho sin verlo. */
  vistoTrabajo: boolean;
  vistoCobro: boolean;
};

export type HechosMant = { llegada: boolean; trabajo: boolean; cobro: boolean };

export function hechosMant(e: EstadoMant): HechosMant {
  const { faltaAlcance, faltaDecision, errCobro } = faltasMant(e.cfg, e.form);
  const llegada = e.status === "in_progress";
  return {
    llegada,
    trabajo: llegada && e.vistoTrabajo && !e.cfg.identificacionPendiente && !faltaAlcance,
    cobro: llegada && e.vistoCobro && !faltaDecision && !errCobro,
  };
}

/** Paso al que se retoma y el más alto al que se puede ir. */
export function pasoDeMant(e: EstadoMant): { paso: number; alcanzable: number } {
  const h = hechosMant(e);
  const alcanzable = !h.llegada ? 1 : !h.trabajo ? 2 : !h.cobro ? 3 : 4;
  return { paso: alcanzable, alcanzable };
}

export function pasosHechosMant(e: EstadoMant): Set<number> {
  const h = hechosMant(e);
  const s = new Set<number>();
  if (h.llegada) s.add(1);
  if (h.trabajo) s.add(2);
  if (h.cobro) s.add(3);
  return s;
}

export function queFaltaMant(e: EstadoMant): FaltaItem[] {
  const { faltaAlcance, faltaDecision, errCobro } = faltasMant(e.cfg, e.form);
  const items: FaltaItem[] = [{ clave: "empezar", texto: "Empezar el mantenimiento", hecho: e.status === "in_progress" }];
  if (e.cfg.identificacionPendiente) items.push({ clave: "identificar", texto: "Identificar el equipo", hecho: false });
  if (e.cfg.pedirAlcance) items.push({ clave: "alcance", texto: "Filtros o filtros + membrana", hecho: !faltaAlcance });
  if (e.cfg.decisionCobro) items.push({ clave: "decision", texto: "Se cobra o garantía", hecho: !faltaDecision });
  if (cobroElegido(e.cfg, e.form.decision)) items.push({ clave: "cobro", texto: "Cobro de la visita", hecho: !errCobro });
  return items;
}
