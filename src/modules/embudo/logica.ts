/**
 * Embudo de ventas (investigación 2026-12-03, E1). Lógica pura, sin BD.
 *
 * Cohorte: los leads CREADOS en el periodo. Para cada uno se mira hasta dónde
 * llegó (aunque fuera después del periodo):
 *   lead → prueba gratuita → propuesta → contrato firmado
 * y, aparte, dos conversiones que importan en Infinity, que cierra muchas
 * ventas fuera del CRM:
 *   · prueba → «se la queda» (prueba aceptada), sobre las pruebas;
 *   · lead → cliente (el lead se convirtió en cliente).
 *
 * Un lead cuenta una sola vez en cada etapa aunque tenga varias pruebas o
 * propuestas. Una prueba o propuesta se ata al lead por `lead_id` o por el
 * cliente en el que se convirtió (`converted_to_customer_id`).
 */

export interface LeadEmbudo {
  id: string;
  /** Clave del origen: «std:<origin>» o «propio:<origen_id>». */
  origen: string;
  comercial: string | null;
  clienteId: string | null;
  convertido: boolean;
}

export interface PruebaEmbudo {
  lead_id: string | null;
  customer_id: string | null;
  aceptada: boolean;
}

export interface PropuestaEmbudo {
  lead_id: string | null;
  customer_id: string | null;
}

export interface ContratoEmbudo {
  customer_id: string | null;
  firmado: boolean;
}

export interface Etapas {
  leads: number;
  pruebas: number;
  seLaQueda: number;
  propuestas: number;
  clientes: number;
  contratos: number;
}

export interface ResultadoEmbudo {
  total: Etapas;
  porOrigen: Map<string, Etapas>;
  /** Clave null = leads sin comercial asignado. */
  porComercial: Map<string | null, Etapas>;
}

const vacio = (): Etapas => ({ leads: 0, pruebas: 0, seLaQueda: 0, propuestas: 0, clientes: 0, contratos: 0 });

export function claveOrigen(origin: string | null | undefined, origenId: string | null | undefined): string {
  return origenId ? `propio:${origenId}` : `std:${origin || "other"}`;
}

export function calcularEmbudo(
  leads: LeadEmbudo[],
  pruebas: PruebaEmbudo[],
  propuestas: PropuestaEmbudo[],
  contratos: ContratoEmbudo[],
): ResultadoEmbudo {
  const pruebaPorLead = new Set<string>();
  const pruebaPorCliente = new Set<string>();
  const aceptadaPorLead = new Set<string>();
  const aceptadaPorCliente = new Set<string>();
  for (const p of pruebas) {
    if (p.lead_id) pruebaPorLead.add(p.lead_id);
    if (p.customer_id) pruebaPorCliente.add(p.customer_id);
    if (p.aceptada) {
      if (p.lead_id) aceptadaPorLead.add(p.lead_id);
      if (p.customer_id) aceptadaPorCliente.add(p.customer_id);
    }
  }
  const propuestaPorLead = new Set<string>();
  const propuestaPorCliente = new Set<string>();
  for (const p of propuestas) {
    if (p.lead_id) propuestaPorLead.add(p.lead_id);
    if (p.customer_id) propuestaPorCliente.add(p.customer_id);
  }
  const clienteConContrato = new Set<string>();
  for (const c of contratos) if (c.firmado && c.customer_id) clienteConContrato.add(c.customer_id);

  const total = vacio();
  const porOrigen = new Map<string, Etapas>();
  const porComercial = new Map<string | null, Etapas>();

  for (const l of leads) {
    const cli = l.clienteId;
    const tienePrueba = pruebaPorLead.has(l.id) || (!!cli && pruebaPorCliente.has(cli));
    const seLaQueda = aceptadaPorLead.has(l.id) || (!!cli && aceptadaPorCliente.has(cli));
    const tienePropuesta = propuestaPorLead.has(l.id) || (!!cli && propuestaPorCliente.has(cli));
    const firmado = !!cli && clienteConContrato.has(cli);
    const esCliente = l.convertido || !!cli;

    const destinos = [total, porOrigen.get(l.origen), porComercial.get(l.comercial)];
    if (!destinos[1]) porOrigen.set(l.origen, (destinos[1] = vacio()));
    if (!destinos[2]) porComercial.set(l.comercial, (destinos[2] = vacio()));
    for (const e of destinos as Etapas[]) {
      e.leads += 1;
      if (tienePrueba) e.pruebas += 1;
      if (seLaQueda) e.seLaQueda += 1;
      if (tienePropuesta) e.propuestas += 1;
      if (esCliente) e.clientes += 1;
      if (firmado) e.contratos += 1;
    }
  }
  return { total, porOrigen, porComercial };
}

/** Porcentaje entero (0–100) o null si el denominador es 0 (no «0 %» inventado). */
export function tasa(parte: number, de: number): number | null {
  if (!de) return null;
  return Math.round((parte / de) * 100);
}

export function textoTasa(parte: number, de: number): string {
  const t = tasa(parte, de);
  return t === null ? "—" : `${t} %`;
}

// ─── Periodo ────────────────────────────────────────────────────────────

export interface Periodo {
  desde: string; // AAAA-MM-DD (incluido)
  hasta: string; // AAAA-MM-DD (incluido)
}

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

function fechaValida(s: string | undefined): s is string {
  return !!s && RE_FECHA.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime());
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Hoy en Madrid (AAAA-MM-DD). */
export function hoyMadrid(ahora: Date): string {
  return ahora.toLocaleDateString("en-CA", { timeZone: "Europe/Madrid" });
}

/**
 * Periodo pedido (?desde=&hasta=) o, si falta o no vale, los últimos 90 días.
 * Si vienen al revés se giran; como mucho 3 años.
 */
export function normalizarPeriodo(sp: { desde?: string; hasta?: string }, ahora: Date): Periodo {
  const hoy = hoyMadrid(ahora);
  let hasta = fechaValida(sp.hasta) ? sp.hasta : hoy;
  let desde = fechaValida(sp.desde) ? sp.desde : sumarDias(hasta, -89);
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  if (sumarDias(desde, 3 * 366) < hasta) desde = sumarDias(hasta, -3 * 366);
  return { desde, hasta };
}

/** Atajos de periodo para los botones del filtro. */
export function atajosPeriodo(ahora: Date): Array<{ etiqueta: string; periodo: Periodo }> {
  const hoy = hoyMadrid(ahora);
  const anio = hoy.slice(0, 4);
  const mes = hoy.slice(0, 7);
  return [
    { etiqueta: "30 días", periodo: { desde: sumarDias(hoy, -29), hasta: hoy } },
    { etiqueta: "90 días", periodo: { desde: sumarDias(hoy, -89), hasta: hoy } },
    { etiqueta: "Este mes", periodo: { desde: `${mes}-01`, hasta: hoy } },
    { etiqueta: "Este año", periodo: { desde: `${anio}-01-01`, hasta: hoy } },
    { etiqueta: "12 meses", periodo: { desde: sumarDias(hoy, -364), hasta: hoy } },
  ];
}

/**
 * Límites ISO del periodo en hora de Madrid (aprox. con el desfase del día:
 * +01:00 en invierno, +02:00 en verano), para filtrar `created_at`.
 */
export function limitesIso(p: Periodo): { desdeIso: string; hastaIso: string } {
  const desfase = (fecha: string) => {
    const d = new Date(`${fecha}T12:00:00Z`);
    const madrid = new Date(d.toLocaleString("en-US", { timeZone: "Europe/Madrid" }));
    const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
    return Math.round((madrid.getTime() - utc.getTime()) / 60_000);
  };
  const aIso = (fecha: string, minutosDelDia: number) => {
    const base = new Date(`${fecha}T00:00:00Z`).getTime() + minutosDelDia * 60_000 - desfase(fecha) * 60_000;
    return new Date(base).toISOString();
  };
  return { desdeIso: aIso(p.desde, 0), hastaIso: aIso(sumarDias(p.hasta, 1), 0) };
}

/** Filas de una tabla del embudo ordenadas por leads (y nombre). */
export function filasOrdenadas<K>(
  mapa: Map<K, Etapas>,
  nombre: (k: K) => string,
): Array<{ clave: K; nombre: string; etapas: Etapas }> {
  return [...mapa.entries()]
    .map(([clave, etapas]) => ({ clave, nombre: nombre(clave), etapas }))
    .sort((a, b) => b.etapas.leads - a.etapas.leads || a.nombre.localeCompare(b.nombre, "es"));
}
