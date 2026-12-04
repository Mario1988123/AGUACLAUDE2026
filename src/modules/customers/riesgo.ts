/**
 * Clientes en riesgo (investigación 2026-12-03, D3; Mario 03-12). Lógica pura.
 *
 * Sustituye a la fórmula antigua (inactividad, cobro rechazado, contrato
 * cancelado…) por SEÑALES REALES, cada una con su motivo legible:
 *
 *   · retirada pedida (orden de retirada abierta)          → 40
 *   · impago en mano vencido (ver impagos-en-mano.ts)      → 30
 *     o cuota marcada como impagada por la oficina (mismos 30, una vez)
 *   · queja del cliente abierta                            → 30
 *   · otra incidencia abierta                              → 20
 *   · mantenimiento vencido sin hacer (> 30 días)          → 25
 *   · fin de permanencia en 60 días o menos                → 20
 *
 * Puntuación acotada a 0-100 (se guarda en customers.churn_score). Está «en
 * riesgo» quien tiene al menos una señal; nivel alto desde 50.
 */

export const DIAS_MANT_VENCIDO = 30;
export const DIAS_FIN_PERMANENCIA_RIESGO = 60;
export const UMBRAL_RIESGO = 20;
export const UMBRAL_RIESGO_ALTO = 50;
export const KIND_CLIENTE_EN_RIESGO = "customer.at_risk";

export const PUNTOS_RIESGO = {
  retirada: 40,
  impago: 30,
  queja: 30,
  incidencia: 20,
  mantenimiento: 25,
  permanencia: 20,
} as const;

export interface SenalesRiesgo {
  /** Visitas de mantenimiento sin cerrar con fecha de hace > 30 días. */
  mantVencidos: number;
  /** Incidencias abiertas con origen «queja del cliente». */
  quejasAbiertas: number;
  /** Resto de incidencias abiertas. */
  incidenciasAbiertas: number;
  /** Órdenes de retirada abiertas (no de prueba gratuita). */
  retiradasPedidas: number;
  /** Pagos en mano vencidos. */
  impagosEnMano: number;
  /** Cuotas mensuales marcadas como impagadas y aún sin cobrar (Mario 2026-12-04). */
  cuotasImpagadas?: number;
  /** Días para el fin de permanencia más cercano (null si no hay). */
  diasFinPermanencia: number | null;
}

export type NivelRiesgo = "alto" | "medio" | "ninguno";

export interface EvaluacionRiesgo {
  puntos: number;
  nivel: NivelRiesgo;
  motivos: string[];
}

export function senalesVacias(): SenalesRiesgo {
  return {
    mantVencidos: 0,
    quejasAbiertas: 0,
    incidenciasAbiertas: 0,
    retiradasPedidas: 0,
    impagosEnMano: 0,
    cuotasImpagadas: 0,
    diasFinPermanencia: null,
  };
}

function plural(n: number, uno: string, varios: string): string {
  return n === 1 ? uno : `${n} ${varios}`;
}

export function evaluarRiesgo(s: SenalesRiesgo): EvaluacionRiesgo {
  let puntos = 0;
  const motivos: string[] = [];
  if (s.retiradasPedidas > 0) {
    puntos += PUNTOS_RIESGO.retirada;
    motivos.push("Ha pedido la retirada del equipo");
  }
  const cuotasImpagadas = s.cuotasImpagadas ?? 0;
  if (s.impagosEnMano > 0 || cuotasImpagadas > 0) puntos += PUNTOS_RIESGO.impago;
  if (s.impagosEnMano > 0) {
    motivos.push(plural(s.impagosEnMano, "Un cobro en mano vencido", "cobros en mano vencidos"));
  }
  if (cuotasImpagadas > 0) {
    motivos.push(plural(cuotasImpagadas, "Una cuota impagada", "cuotas impagadas"));
  }
  if (s.quejasAbiertas > 0) {
    puntos += PUNTOS_RIESGO.queja;
    motivos.push(plural(s.quejasAbiertas, "Una queja abierta", "quejas abiertas"));
  }
  if (s.incidenciasAbiertas > 0) {
    puntos += PUNTOS_RIESGO.incidencia;
    motivos.push(plural(s.incidenciasAbiertas, "Una incidencia abierta", "incidencias abiertas"));
  }
  if (s.mantVencidos > 0) {
    puntos += PUNTOS_RIESGO.mantenimiento;
    motivos.push(
      plural(s.mantVencidos, "Un mantenimiento vencido sin hacer", "mantenimientos vencidos sin hacer"),
    );
  }
  if (
    s.diasFinPermanencia !== null &&
    s.diasFinPermanencia >= 0 &&
    s.diasFinPermanencia <= DIAS_FIN_PERMANENCIA_RIESGO
  ) {
    puntos += PUNTOS_RIESGO.permanencia;
    motivos.push(
      s.diasFinPermanencia === 0
        ? "La permanencia termina hoy"
        : `La permanencia termina en ${s.diasFinPermanencia} ${s.diasFinPermanencia === 1 ? "día" : "días"}`,
    );
  }
  puntos = Math.min(100, puntos);
  const nivel: NivelRiesgo =
    puntos >= UMBRAL_RIESGO_ALTO ? "alto" : puntos >= UMBRAL_RIESGO ? "medio" : "ninguno";
  return { puntos, nivel, motivos };
}

/** ¿Acaba de entrar en riesgo? (antes por debajo del umbral o sin calcular). */
export function entraEnRiesgo(anterior: number | null, nueva: number): boolean {
  return nueva >= UMBRAL_RIESGO && (anterior === null || anterior < UMBRAL_RIESGO);
}

/**
 * Agrupa los clientes cuya puntuación CAMBIA por la nueva puntuación, para
 * actualizarlos con pocas consultas.
 */
export function agruparCambios(
  clientes: Array<{ id: string; churn_score: number | null }>,
  puntuacion: (id: string) => number,
): Map<number, string[]> {
  const grupos = new Map<number, string[]>();
  for (const c of clientes) {
    const nuevo = puntuacion(c.id);
    if (c.churn_score === nuevo) continue;
    const lista = grupos.get(nuevo) ?? [];
    lista.push(c.id);
    grupos.set(nuevo, lista);
  }
  return grupos;
}

/** Trocea una lista en tramos de tamaño fijo. */
export function enTramos<T>(lista: T[], tam: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tam) out.push(lista.slice(i, i + tam));
  return out;
}

/** Nombre visible de un cliente (persona o empresa). */
export function nombreDeCliente(c: {
  party_kind?: string | null;
  legal_name?: string | null;
  trade_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
} | null | undefined): string {
  if (!c) return "Cliente";
  if (c.party_kind === "company") return c.trade_name || c.legal_name || "Cliente";
  return `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim() || c.trade_name || c.legal_name || "Cliente";
}
