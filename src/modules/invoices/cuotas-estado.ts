/**
 * Estados de las cuotas mensuales e impago manual (Mario 2026-12-04). Lógica
 * PURA, sin BD.
 *
 * Modelo copiado de «Cracks gestión» (remesa cobrada al generarla + recibo
 * devuelto a mano + cobro posterior con su medio):
 *
 *  · Contrato domiciliado (Tadossi emite el recibo fuera del CRM): la cuota
 *    del mes nace COBRADA («Pasada por Tadossi») el día que la genera el cron.
 *  · Otro método (transferencia): nace PENDIENTE, como siempre.
 *  · La oficina (admin de empresa) puede marcar cualquier cuota como IMPAGADA
 *    (con motivo opcional) y, cuando se regulariza, como COBRADA con el método.
 *
 * Estado guardado en `contract_payments`:
 *  · status 'validated' + pasada_tadossi_at          → Pasada por Tadossi
 *  · status 'validated' | 'collected_pending_validation' → Cobrada
 *  · status 'pending'                               → Pendiente
 *  · impagada_at + status 'rejected' | 'pending'    → Impagada
 *  · impagada_at + status cobrado                   → Devuelta, cobrada después
 *  · status 'cancelled'                             → Anulada
 */

import { camposApunteValidadoPorAdmin } from "@/modules/contracts/cobro-apunte";

export type EstadoCuota =
  | "tadossi"
  | "cobrada"
  | "pendiente"
  | "impagada"
  | "regularizada"
  | "anulada"
  /** Lo que la financiera paga a la empresa en un renting (no es una cuota; Mario 2026-12-04). */
  | "financiera";

export const ETIQUETA_ESTADO_CUOTA: Record<EstadoCuota, string> = {
  tadossi: "Pasada por Tadossi",
  cobrada: "Cobrada",
  pendiente: "Pendiente",
  impagada: "Impagada",
  regularizada: "Devuelta, cobrada después",
  anulada: "Anulada",
  financiera: "Cobrado por financiera",
};

export interface CuotaGuardada {
  status: string;
  pasada_tadossi_at?: string | null;
  impagada_at?: string | null;
}

const ESTADOS_COBRADOS = ["validated", "collected_pending_validation"];

export function estadoCuota(p: CuotaGuardada): EstadoCuota {
  if (p.status === "cancelled") return "anulada";
  const cobrado = ESTADOS_COBRADOS.includes(p.status);
  if (p.impagada_at) return cobrado ? "regularizada" : "impagada";
  if (cobrado) return p.pasada_tadossi_at ? "tadossi" : "cobrada";
  return "pendiente";
}

/** Se puede marcar impagada: cobrada (por Tadossi o a mano), regularizada o pendiente. */
export function puedeMarcarImpagada(e: EstadoCuota): boolean {
  return e === "tadossi" || e === "cobrada" || e === "regularizada" || e === "pendiente";
}

/** Se puede marcar cobrada a mano: impagada o pendiente. */
export function puedeMarcarCobrada(e: EstadoCuota): boolean {
  return e === "impagada" || e === "pendiente";
}

// ---------------------------------------------------------------------------
// Domiciliación (Tadossi)
// ---------------------------------------------------------------------------

/**
 * [decide] Primer mes que se da por cobrado solo. Las cuotas de meses
 * anteriores que el cron recupere (ventana de 2 meses) siguen naciendo
 * pendientes: nada de cobros retroactivos de golpe.
 */
export const TADOSSI_AUTOMATICO_DESDE = "2026-12";

/**
 * ¿El contrato se cobra por domiciliación? `contracts.payment_method_recurring`
 * solo admite 'direct_debit' | 'transfer'; vacío = domiciliación (es lo que
 * enseña la ficha del contrato: «direct_debit (default, SEPA)»).
 */
export function esContratoDomiciliado(metodoRecurrente: string | null | undefined): boolean {
  return metodoRecurrente == null || metodoRecurrente === "direct_debit";
}

export function cuotaSePasaPorTadossi(args: {
  metodoRecurrente: string | null | undefined;
  /** «AAAA-MM» de la cuota. */
  mes: string;
}): boolean {
  return esContratoDomiciliado(args.metodoRecurrente) && args.mes >= TADOSSI_AUTOMATICO_DESDE;
}

// ---------------------------------------------------------------------------
// Transiciones (lo que se escribe en contract_payments)
// ---------------------------------------------------------------------------

export const MOTIVOS_IMPAGO = [
  "Devuelta por el banco",
  "Saldo insuficiente",
  "Cuenta cancelada o bloqueada",
  "El cliente rechazó el cargo",
  "No ha pagado",
] as const;

export const METODOS_COBRO_MANUAL = [
  { valor: "transfer", etiqueta: "Transferencia" },
  { valor: "cash", etiqueta: "Efectivo" },
  { valor: "card", etiqueta: "Tarjeta" },
  { valor: "bizum", etiqueta: "Bizum" },
  { valor: "direct_debit", etiqueta: "Domiciliación (nuevo cargo)" },
] as const;

export type MetodoCobroManual = (typeof METODOS_COBRO_MANUAL)[number]["valor"];

export function esMetodoCobroManual(v: unknown): v is MetodoCobroManual {
  return METODOS_COBRO_MANUAL.some((m) => m.valor === v);
}

export function etiquetaMetodo(v: string | null | undefined): string {
  if (!v) return "";
  return METODOS_COBRO_MANUAL.find((m) => m.valor === v)?.etiqueta.replace(" (nuevo cargo)", "") ?? v;
}

/** Motivo limpio (opcional, como mucho 500 caracteres). */
export function limpiarMotivo(m: string | null | undefined): string | null {
  const t = (m ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 500) : null;
}

export type Transicion =
  | { ok: true; update: Record<string, unknown>; desde: EstadoCuota }
  | { ok: false; error: string };

export function transicionImpago(
  p: CuotaGuardada,
  args: { ahora: string; usuarioId: string; motivo?: string | null },
): Transicion {
  const desde = estadoCuota(p);
  if (desde === "impagada") return { ok: false, error: "Esta cuota ya está marcada como impagada." };
  if (!puedeMarcarImpagada(desde)) {
    return { ok: false, error: `Una cuota ${ETIQUETA_ESTADO_CUOTA[desde].toLowerCase()} no se puede marcar como impagada.` };
  }
  return {
    ok: true,
    desde,
    update: {
      status: "rejected",
      impagada_at: args.ahora,
      impagada_por: args.usuarioId,
      impago_motivo: limpiarMotivo(args.motivo),
      cobrada_manual_metodo: null,
    },
  };
}

export function transicionCobro(
  p: CuotaGuardada,
  args: {
    ahora: string;
    usuarioId: string;
    metodo: string;
    /** Cuándo se cobró de verdad (ISO); por defecto, ahora. */
    fechaCobro?: string | null;
  },
): Transicion {
  const desde = estadoCuota(p);
  if (!esMetodoCobroManual(args.metodo)) return { ok: false, error: "Elige cómo se ha cobrado." };
  if (!puedeMarcarCobrada(desde)) {
    return { ok: false, error: `Una cuota ${ETIQUETA_ESTADO_CUOTA[desde].toLowerCase()} no se puede marcar como cobrada.` };
  }
  // Mario 2026-12-04: lo registra la administración → nace VALIDADA con la
  // fecha real del cobro (no pasa por la validación de /wallet).
  const cobradaEn = args.fechaCobro || args.ahora;
  return {
    ok: true,
    desde,
    update: {
      status: "validated",
      collected_at: cobradaEn,
      collected_by_user_id: args.usuarioId,
      validated_at: cobradaEn,
      validated_by_user_id: args.usuarioId,
      cobrada_manual_metodo: args.metodo,
    },
  };
}

// ---------------------------------------------------------------------------
// Apunte de cartera al cobrar a mano (Mario 2026-12-04)
// ---------------------------------------------------------------------------

/** Métodos cobrados «en mano» que dejan apunte en la cartera. La domiciliación (nuevo cargo) no. */
export const METODOS_CON_APUNTE = ["cash", "card", "bizum", "transfer"] as const;

export function metodoLlevaApunte(metodo: string): boolean {
  return (METODOS_CON_APUNTE as readonly string[]).includes(metodo);
}

/**
 * Qué hacer con la cartera al marcar cobrada una cuota:
 *  · «reutilizar»: tiene apunte pendiente o rechazado (contratos por
 *    transferencia, con su factura): se valida ese mismo.
 *  · «crear»: no tiene apunte vivo y el método es en mano → apunte nuevo,
 *    ya validado (lo registra la administración: camposApunteValidadoPorAdmin).
 *  · «ninguno»: domiciliación (lo cobra el banco) o el apunte ya tiene dinero.
 */
export function decidirApunteAlCobrar(
  metodo: string,
  apunte: { status: string } | null,
): "reutilizar" | "crear" | "ninguno" {
  if (apunte && (apunte.status === "pending" || apunte.status === "rejected")) return "reutilizar";
  if (apunte && apunte.status !== "cancelled") return "ninguno";
  return metodoLlevaApunte(metodo) ? "crear" : "ninguno";
}

// ---------------------------------------------------------------------------
// Historial
// ---------------------------------------------------------------------------

export interface FilaHistorial {
  id: string;
  periodo: string | null;
  concepto: string;
  importe_cents: number;
  estado: EstadoCuota;
  /** Fecha del último cambio de estado (ISO). */
  fecha: string | null;
  /** Quién lo marcó: nombre, «Automático (Tadossi)» o null. */
  quien: string | null;
  motivo: string | null;
  metodo: string | null;
  /**
   * Quién la cobró en mano si hay un apunte de cartera de esta cuota aún sin
   * validar (Mario 2026-12-04): bloquea «Marcar cobrada» y el cobro manual.
   */
  cobro_sin_validar?: string | null;
}

export interface CuotaParaHistorial extends CuotaGuardada {
  id: string;
  concept: string;
  amount_cents: number;
  periodo?: string | null;
  created_at: string;
  validated_at?: string | null;
  validated_by_user_id?: string | null;
  collected_at?: string | null;
  collected_by_user_id?: string | null;
  impagada_por?: string | null;
  impago_motivo?: string | null;
  cobrada_manual_metodo?: string | null;
  method?: string | null;
}

/** «2026-12» → «diciembre de 2026». */
export function nombreMes(periodo: string | null | undefined): string {
  if (!periodo || !/^\d{4}-\d{2}$/.test(periodo)) return "";
  const [y, m] = periodo.split("-").map(Number) as [number, number];
  const mes = new Intl.DateTimeFormat("es-ES", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  return `${mes} de ${y}`;
}

export function filaHistorial(p: CuotaParaHistorial, nombres: ReadonlyMap<string, string>): FilaHistorial {
  const estado = estadoCuota(p);
  const nombre = (id: string | null | undefined) => (id ? nombres.get(id) ?? "Usuario" : null);
  let fecha: string | null = p.created_at;
  let quien: string | null = null;
  let metodo: string | null = null;
  switch (estado) {
    case "tadossi":
      fecha = p.pasada_tadossi_at ?? p.validated_at ?? p.created_at;
      quien = "Automático (Tadossi)";
      metodo = "direct_debit";
      break;
    case "cobrada":
    case "regularizada":
      // Fecha del cobro (un cobro manual puede ser de días atrás).
      fecha = p.collected_at ?? p.validated_at ?? p.created_at;
      quien = nombre(p.validated_by_user_id ?? p.collected_by_user_id);
      metodo = p.cobrada_manual_metodo ?? p.method ?? null;
      break;
    case "impagada":
      fecha = p.impagada_at ?? p.created_at;
      quien = nombre(p.impagada_por);
      break;
    default:
      break;
  }
  return {
    id: p.id,
    // Un cobro manual no es la cuota de ningún mes (aunque su nota lleve una fecha).
    periodo: p.periodo ?? (esConceptoCobroManual(p.concept) ? null : (/(\d{4}-\d{2})/.exec(p.concept)?.[1] ?? null)),
    concepto: p.concept,
    importe_cents: p.amount_cents,
    estado,
    fecha,
    quien,
    motivo: estado === "impagada" || estado === "regularizada" ? p.impago_motivo ?? null : null,
    metodo,
  };
}

export interface TotalesHistorial {
  cobrado_cents: number;
  pendiente_cents: number;
  impagado_cents: number;
  impagadas: number;
}

export function totalesHistorial(filas: ReadonlyArray<Pick<FilaHistorial, "estado" | "importe_cents">>): TotalesHistorial {
  const t: TotalesHistorial = { cobrado_cents: 0, pendiente_cents: 0, impagado_cents: 0, impagadas: 0 };
  for (const f of filas) {
    if (f.estado === "tadossi" || f.estado === "cobrada" || f.estado === "regularizada" || f.estado === "financiera") {
      t.cobrado_cents += f.importe_cents;
    }
    else if (f.estado === "pendiente") t.pendiente_cents += f.importe_cents;
    else if (f.estado === "impagada") {
      t.impagado_cents += f.importe_cents;
      t.impagadas += 1;
    }
  }
  return t;
}

// ---------------------------------------------------------------------------
// Cobro manual desde el historial (Mario 2026-12-04)
// ---------------------------------------------------------------------------

/** Todo cobro manual suelto empieza así (lo usa el historial para listarlo). */
export const PREFIJO_COBRO_MANUAL = "Cobro manual";

export const MOTIVOS_COBRO_MANUAL = [
  { valor: "regularizacion", etiqueta: "Regularización" },
  { valor: "cuota_atrasada", etiqueta: "Cuota atrasada" },
  { valor: "otro", etiqueta: "Otro" },
] as const;

export type MotivoCobroManual = (typeof MOTIVOS_COBRO_MANUAL)[number]["valor"];

export function esConceptoCobroManual(concepto: string | null | undefined): boolean {
  return (concepto ?? "").trim().toLowerCase().startsWith(PREFIJO_COBRO_MANUAL.toLowerCase());
}

/** «Cobro manual · Regularización · nota». */
export function conceptoCobroManual(motivo: MotivoCobroManual, nota: string | null): string {
  const etiqueta = MOTIVOS_COBRO_MANUAL.find((m) => m.valor === motivo)?.etiqueta ?? "Otro";
  const partes = [PREFIJO_COBRO_MANUAL, etiqueta];
  if (nota) partes.push(nota.slice(0, 120));
  return partes.join(" · ");
}

/** Máximo de un cobro manual: 100.000 € (un error de teclado no se cuela). */
export const MAX_COBRO_MANUAL_CENTS = 10_000_000;
/** Cuántos días atrás puede ir la fecha de un cobro manual (2 años). */
export const DIAS_ATRAS_COBRO_MANUAL = 730;

export interface EntradaCobroManual {
  importeCents: unknown;
  /** AAAA-MM-DD (día del cobro, hora de Madrid). */
  fecha: unknown;
  metodo: unknown;
  motivo: unknown;
  nota?: unknown;
}

export type CobroManualValidado =
  | {
      ok: true;
      importeCents: number;
      fecha: string;
      metodo: (typeof METODOS_CON_APUNTE)[number];
      motivo: MotivoCobroManual;
      nota: string | null;
    }
  | { ok: false; error: string };

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Valida lo que llega del formulario. `hoy` = AAAA-MM-DD en Madrid. */
export function validarCobroManual(e: EntradaCobroManual, hoy: string): CobroManualValidado {
  const importe = typeof e.importeCents === "number" ? e.importeCents : Number(e.importeCents);
  if (!Number.isInteger(importe) || importe <= 0) return { ok: false, error: "Indica un importe mayor que cero." };
  if (importe > MAX_COBRO_MANUAL_CENTS) return { ok: false, error: "El importe es demasiado alto (máximo 100.000 €)." };
  const fecha = typeof e.fecha === "string" ? e.fecha.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(`${fecha}T00:00:00Z`))) {
    return { ok: false, error: "Indica la fecha del cobro." };
  }
  if (new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) {
    return { ok: false, error: "La fecha del cobro no es válida." };
  }
  if (fecha > hoy) return { ok: false, error: "La fecha del cobro no puede ser futura." };
  if (diasEntre(fecha, hoy) > DIAS_ATRAS_COBRO_MANUAL) {
    return { ok: false, error: "La fecha del cobro es de hace más de dos años." };
  }
  const metodo = typeof e.metodo === "string" ? e.metodo : "";
  if (!metodoLlevaApunte(metodo)) return { ok: false, error: "Elige cómo se ha cobrado." };
  const motivo = MOTIVOS_COBRO_MANUAL.find((m) => m.valor === e.motivo)?.valor;
  if (!motivo) return { ok: false, error: "Elige el concepto del cobro." };
  const nota = limpiarMotivo(typeof e.nota === "string" ? e.nota : null);
  if (motivo === "otro" && !nota) return { ok: false, error: "Con «Otro», escribe de qué es el cobro." };
  return {
    ok: true,
    importeCents: importe,
    fecha,
    metodo: metodo as (typeof METODOS_CON_APUNTE)[number],
    motivo,
    nota,
  };
}

/**
 * Instante que se guarda como fecha del cobro: hoy → ahora; otro día → las
 * 12:00 UTC de ese día (cae en el mismo día en Madrid, verano o invierno).
 */
export function instanteCobro(fecha: string, hoy: string, ahoraIso: string): string {
  return fecha === hoy ? ahoraIso : `${fecha}T12:00:00.000Z`;
}

/**
 * Filas de un cobro manual SUELTO (sin cuota): el pago del contrato (con la
 * clave de idempotencia como id: dos clics = un insert) y su apunte de
 * cartera. Lo registra la administración: los dos nacen YA VALIDADOS con la
 * fecha real (efectivo → liquidado; resto → confirmado en banco).
 */
export function filasCobroManual(a: {
  clave: string;
  companyId: string;
  contractId: string;
  customerId: string | null;
  usuarioId: string;
  /** Instante del cobro (instanteCobro). */
  cuando: string;
  importeCents: number;
  metodo: string;
  motivo: MotivoCobroManual;
  nota: string | null;
}): { pago: Record<string, unknown>; apunte: Record<string, unknown> } {
  const concepto = conceptoCobroManual(a.motivo, a.nota);
  return {
    pago: {
      id: a.clave,
      company_id: a.companyId,
      contract_id: a.contractId,
      concept: concepto,
      amount_cents: a.importeCents,
      method: a.metodo,
      moment: "intermediate",
      status: "validated",
      collected_at: a.cuando,
      collected_by_user_id: a.usuarioId,
      validated_at: a.cuando,
      validated_by_user_id: a.usuarioId,
      cobrada_manual_metodo: a.metodo,
      notes: a.nota,
    },
    apunte: {
      company_id: a.companyId,
      contract_id: a.contractId,
      contract_payment_id: a.clave,
      customer_id: a.customerId,
      concept: concepto,
      amount_cents: a.importeCents,
      ...camposApunteValidadoPorAdmin({ metodo: a.metodo, usuarioId: a.usuarioId, cuando: a.cuando }),
      notes: a.nota,
    },
  };
}

/** Al vincular el cobro a una cuota, el importe tiene que ser el de la cuota (sin cobros parciales). */
export function errorVinculoCuota(cuota: { amount_cents: number; estado: EstadoCuota }, importeCents: number): string | null {
  if (!puedeMarcarCobrada(cuota.estado)) {
    return `Esa cuota está ${ETIQUETA_ESTADO_CUOTA[cuota.estado].toLowerCase()}: no se le puede aplicar un cobro.`;
  }
  if (cuota.amount_cents !== importeCents) {
    return "El importe tiene que ser el de la cuota. Para un pago parcial, regístralo sin vincular.";
  }
  return null;
}

/** Ordena de más reciente a más antiguo por periodo (y fecha de alta). */
export function ordenarHistorial<T extends { periodo: string | null; fecha: string | null }>(filas: T[]): T[] {
  return [...filas].sort((a, b) => {
    // Sin mes (1ª cuota antigua, cobro manual): el mes de su fecha.
    const pa = a.periodo ?? (a.fecha ?? "").slice(0, 7);
    const pb = b.periodo ?? (b.fecha ?? "").slice(0, 7);
    if (pa !== pb) return pa < pb ? 1 : -1;
    return (b.fecha ?? "").localeCompare(a.fecha ?? "");
  });
}
