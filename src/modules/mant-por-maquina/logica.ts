/**
 * Mantenimiento POR MÁQUINA (decisiones de Mario del 2026-12-02).
 *
 * Funciones PURAS (sin BD): sirven en servidor y cliente y llevan tests.
 *
 *  - Cada línea del contrato lleva sus condiciones (incluido, periodicidad,
 *    meses incluidos, precio), copiadas de la propuesta; de la línea pasan a
 *    la máquina al instalarla.
 *  - La serie de cada máquina se ANCLA AL INICIO DEL CONTRATO
 *    (service_start_date), no a su instalación. Si una máquina se instala
 *    después, sus visitas siguen ese calendario y no se programa ninguna
 *    anterior a su instalación.
 *  - Contratos de siempre (líneas sin condiciones) siguen el camino por
 *    contrato: `caminoMantenimiento` decide.
 *  - Visita extra: decisión de cobro «pendiente de decidir / se cobra /
 *    garantía», que se cierra al finalizar la visita.
 */
import { fechasTeoricasContrato, yaExisteVisita, type VisitaExistente } from "@/modules/maintenance/calendario-visitas";

// ---------------------------------------------------------------------------
// Condiciones
// ---------------------------------------------------------------------------

export interface CondicionesMant {
  incluido: boolean;
  periodicidadMeses: number | null;
  mesesIncluidos: number | null;
  /** «AAAA-MM-DD» o null. */
  hasta: string | null;
  /** Precio del mantenimiento cuando NO está incluido (céntimos). */
  precioCents: number | null;
}

/** Línea de la propuesta tal como se lee de proposal_items. */
export interface LineaPropuestaMant {
  maintenance_included: boolean | null;
  maintenance_periodicity_months: number | null;
  maintenance_until_date: string | null;
  maintenance_price_cents: number | null;
  /** Incluido sin fecha de fin (alquiler, 2026-12-18). */
  maintenance_indefinido?: boolean | null;
}

const DIA_MS = 86_400_000;

/**
 * Mantenimiento incluido «indefinido» (alquiler, 2026-12-18): en el contrato
 * y en la máquina se guarda como estos meses incluidos y sin fecha. Es el
 * tope que ya aplicaba `mesesIncluidosDeLinea`, así que ningún cálculo cambia.
 */
export const MESES_MANT_INDEFINIDO = 600;

/** ¿Estos meses incluidos son «indefinido»? */
export function esMesesIndefinido(meses: number | null | undefined): boolean {
  return typeof meses === "number" && meses >= MESES_MANT_INDEFINIDO;
}

function periodicidadValida(p: unknown): number | null {
  return typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 120 ? p : null;
}

/**
 * Meses incluidos de una línea: hasta su fecha «cubierto hasta» contados
 * desde `ahora` (igual que se calcula hoy para el contrato), o la duración
 * del contrato, o 12.
 */
export function mesesIncluidosDeLinea(
  hasta: string | null,
  ahora: Date,
  duracionMeses: number | null,
): number {
  if (hasta) {
    const t = new Date(hasta).getTime();
    if (!isNaN(t)) {
      return Math.min(
        MESES_MANT_INDEFINIDO,
        Math.max(1, Math.round((t - ahora.getTime()) / (DIA_MS * 30.44))),
      );
    }
  }
  return duracionMeses && duracionMeses > 0 ? Math.min(MESES_MANT_INDEFINIDO, duracionMeses) : 12;
}

/**
 * Columnas de contract_items con las condiciones de la línea de la propuesta.
 * maintenance_included siempre va con valor (true/false): es lo que marca el
 * contrato como «por máquina».
 */
export function columnasLineaContrato(
  it: LineaPropuestaMant,
  ahora: Date,
  duracionMeses: number | null,
): {
  maintenance_included: boolean;
  maintenance_periodicity_months: number | null;
  maintenance_months_included: number | null;
  maintenance_until_date: string | null;
  maintenance_price_cents: number | null;
} {
  const incluido = it.maintenance_included === true;
  const indefinido = incluido && it.maintenance_indefinido === true;
  const periodicidad = periodicidadValida(it.maintenance_periodicity_months);
  return {
    maintenance_included: incluido,
    maintenance_periodicity_months: periodicidad ?? (incluido ? 12 : null),
    maintenance_months_included: !incluido
      ? null
      : indefinido
        ? MESES_MANT_INDEFINIDO
        : mesesIncluidosDeLinea(it.maintenance_until_date, ahora, duracionMeses),
    maintenance_until_date: incluido && !indefinido ? (it.maintenance_until_date ?? null) : null,
    maintenance_price_cents:
      !incluido && typeof it.maintenance_price_cents === "number" && it.maintenance_price_cents >= 0
        ? it.maintenance_price_cents
        : null,
  };
}

/** Línea del contrato tal como se lee de contract_items (columnas nuevas). */
export interface LineaContratoMant {
  maintenance_included?: boolean | null;
  maintenance_periodicity_months?: number | null;
  maintenance_months_included?: number | null;
  maintenance_until_date?: string | null;
  maintenance_price_cents?: number | null;
}

export type CaminoMantenimiento = "por_maquina" | "por_contrato";

/**
 * Camino del contrato: «por máquina» si alguna de sus líneas tiene
 * condiciones propias (maintenance_included no nulo, solo lo escriben los
 * contratos creados con este código); si no, el de siempre.
 */
export function caminoMantenimiento(lineas: LineaContratoMant[] | null): CaminoMantenimiento {
  if (!lineas || lineas.length === 0) return "por_contrato";
  return lineas.some((l) => l.maintenance_included === true || l.maintenance_included === false)
    ? "por_maquina"
    : "por_contrato";
}

/** Condiciones de una línea del contrato (null si no tiene). */
export function condicionesDeLinea(l: LineaContratoMant | null | undefined): CondicionesMant | null {
  if (!l || (l.maintenance_included !== true && l.maintenance_included !== false)) return null;
  return {
    incluido: l.maintenance_included,
    periodicidadMeses: periodicidadValida(l.maintenance_periodicity_months),
    mesesIncluidos: l.maintenance_months_included ?? null,
    hasta: l.maintenance_until_date ?? null,
    precioCents: l.maintenance_price_cents ?? null,
  };
}

/** Columnas de customer_equipment con las condiciones de su línea. */
export function columnasMaquina(
  contractItemId: string,
  c: CondicionesMant,
): Record<string, unknown> {
  return {
    contract_item_id: contractItemId,
    mant_incluido_contrato: c.incluido,
    mant_periodicidad_meses: c.periodicidadMeses,
    mant_meses_incluidos: c.mesesIncluidos,
    mant_hasta: c.hasta,
    mant_precio_contrato_cents: c.precioCents,
  };
}

/** Máquina tal como se lee de customer_equipment (columnas nuevas). */
export interface MaquinaMantCols {
  mant_incluido_contrato?: boolean | null;
  mant_periodicidad_meses?: number | null;
  mant_meses_incluidos?: number | null;
  mant_hasta?: string | null;
  mant_precio_contrato_cents?: number | null;
}

/**
 * Condiciones efectivas de una máquina: las suyas si las tiene; si no (la
 * copia al instalar falló), las de su línea del contrato.
 */
export function condicionesDeMaquina(
  eq: MaquinaMantCols,
  linea: LineaContratoMant | null | undefined,
): CondicionesMant | null {
  if (eq.mant_incluido_contrato === true || eq.mant_incluido_contrato === false) {
    return {
      incluido: eq.mant_incluido_contrato,
      periodicidadMeses: periodicidadValida(eq.mant_periodicidad_meses),
      mesesIncluidos: eq.mant_meses_incluidos ?? null,
      hasta: eq.mant_hasta ?? null,
      precioCents: eq.mant_precio_contrato_cents ?? null,
    };
  }
  return condicionesDeLinea(linea);
}

/** Texto corto para la ficha del equipo y la del contrato. */
export function textoCondiciones(c: CondicionesMant | null): string | null {
  if (!c) return null;
  const cada = c.periodicidadMeses ? `cada ${c.periodicidadMeses} meses` : null;
  if (c.incluido) {
    const partes = ["Mantenimiento incluido", cada];
    if (esMesesIndefinido(c.mesesIncluidos)) partes.push("indefinido");
    else if (c.mesesIncluidos) partes.push(`${c.mesesIncluidos} meses`);
    if (c.hasta && !esMesesIndefinido(c.mesesIncluidos)) partes.push(`hasta ${fechaCorta(c.hasta)}`);
    return partes.filter(Boolean).join(" · ");
  }
  const precio =
    c.precioCents != null
      ? `${(c.precioCents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € por visita`
      : null;
  return ["Mantenimiento no incluido", cada, precio].filter(Boolean).join(" · ");
}

function fechaCorta(clave: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(clave);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : clave;
}

// ---------------------------------------------------------------------------
// Serie por máquina
// ---------------------------------------------------------------------------

/**
 * Nº de visitas con la regla de cobertura de filtros (la de siempre): cada
 * visita cubre `periodicidad` meses y la última no se hace si su cobertura
 * llega al final. 48 meses cada 12 → 3 visitas (12, 24, 36).
 */
export function totalVisitasCobertura(meses: number, periodicidad: number): number {
  if (!(meses > 0) || !(periodicidad > 0)) return 0;
  let n = Math.floor(meses / periodicidad);
  if (meses % periodicidad === 0 && n > 0) n -= 1;
  return Math.max(0, n);
}

export interface MaquinaSerie {
  id: string;
  /** customer_equipment.installed_at («AAAA-MM-DD») o null. */
  installedAt: string | null;
  condiciones: CondicionesMant | null;
  /** Horeca o extra del pack: sin visitas propias. */
  sinMantenimiento: boolean;
}

export interface VisitaExistenteMaquina extends VisitaExistente {
  customer_equipment_id: string | null;
  /** maintenance_jobs.kind; sin él cuenta como 'contracted' (lo de siempre). */
  kind?: string | null;
}

/** Tolerancia de duplicados por máquina (igual que la serie de «Añadir equipo»). */
export const TOLERANCIA_MAQUINA_MS = 7 * DIA_MS;

/**
 * Visitas que faltan por crear en la ventana [ahora, hasta] para cada máquina:
 *  - fechas ancla + n·periodicidad (n = 1..total por cobertura);
 *  - nunca antes de la instalación de la máquina;
 *  - sin repetir una visita CONTRATADA de esa máquina a ±tolerancia (fecha
 *    actual u original, para que mover una visita no la vuelva a crear).
 */
export function planSerieMaquinas(input: {
  ancla: Date;
  ahora: Date;
  hasta: Date;
  maquinas: MaquinaSerie[];
  existentes: VisitaExistenteMaquina[];
  /** Meses si la máquina no los trae (los del contrato). */
  mesesPorDefecto: number;
  toleranciaMs?: number;
}): Array<{ equipoId: string; fecha: Date; idx: number }> {
  const tol = input.toleranciaMs ?? TOLERANCIA_MAQUINA_MS;
  const out: Array<{ equipoId: string; fecha: Date; idx: number }> = [];
  if (isNaN(input.ancla.getTime())) return out;
  for (const m of input.maquinas) {
    const c = m.condiciones;
    if (m.sinMantenimiento || !c || !c.incluido || !c.periodicidadMeses) continue;
    const meses = c.mesesIncluidos ?? input.mesesPorDefecto;
    const total = totalVisitasCobertura(meses, c.periodicidadMeses);
    if (total <= 0) continue;
    let desde = input.ahora;
    if (m.installedAt) {
      const inst = new Date(m.installedAt);
      if (!isNaN(inst.getTime()) && inst.getTime() > desde.getTime()) desde = inst;
    }
    // Solo las contratadas de esa máquina tapan una de la serie: una visita
    // puntual o de garantía a ±7 días no la sustituye (auditoría 2026-12-03 M6).
    const suyas = input.existentes.filter(
      (e) => e.customer_equipment_id === m.id && (e.kind ?? "contracted") === "contracted",
    );
    const fechas = fechasTeoricasContrato({
      base: input.ancla,
      periodicidadMeses: c.periodicidadMeses,
      totalVisitas: total,
      desde,
      hasta: input.hasta,
    });
    for (const f of fechas) {
      if (!yaExisteVisita(f.fecha, suyas, tol)) out.push({ equipoId: m.id, fecha: f.fecha, idx: f.idx });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Visita extra: decisión de cobro
// ---------------------------------------------------------------------------

export type DecisionCobro = "pendiente_decidir" | "cobrar" | "garantia";
export type DecisionCierre = "cobrar" | "garantia";

export const ETIQUETA_DECISION: Record<DecisionCobro, string> = {
  pendiente_decidir: "Cobro pendiente de decidir",
  cobrar: "Se cobra",
  garantia: "Garantía (no se cobra)",
};

export function esDecisionCobro(v: unknown): v is DecisionCobro {
  return v === "pendiente_decidir" || v === "cobrar" || v === "garantia";
}

/**
 * ¿Se cobra la visita? Lo decidido por una persona manda; sin decisión (o
 * pendiente) se usa la regla de siempre (k > N).
 */
export function seCobraConDecision(decision: DecisionCobro | null, seCobraPorN: boolean): boolean {
  if (decision === "cobrar") return true;
  if (decision === "garantia") return false;
  return seCobraPorN;
}

/**
 * Decisión con la que se cierra la visita. Lanza un error legible si la
 * visita estaba pendiente de decidir y no llega ninguna. Si ya estaba
 * decidida, se respeta lo anotado: solo la oficina (admin/dirección,
 * `puedeCambiarDecidida`) la cambia al cerrar (auditoría 2026-12-03, M1).
 */
export function decisionAlCerrar(
  guardada: DecisionCobro | null,
  enviada: DecisionCierre | null | undefined,
  puedeCambiarDecidida = false,
): DecisionCierre | null {
  if (enviada === "cobrar" || enviada === "garantia") {
    if (guardada == null) return null;
    if (guardada === "pendiente_decidir" || puedeCambiarDecidida) return enviada;
    return guardada;
  }
  if (guardada === "pendiente_decidir") {
    throw new Error("Elige si la visita se cobra o entra en garantía");
  }
  return guardada === "cobrar" || guardada === "garantia" ? guardada : null;
}
