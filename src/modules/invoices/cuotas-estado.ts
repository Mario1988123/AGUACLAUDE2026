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

export type EstadoCuota =
  | "tadossi"
  | "cobrada"
  | "pendiente"
  | "impagada"
  | "regularizada"
  | "anulada";

export const ETIQUETA_ESTADO_CUOTA: Record<EstadoCuota, string> = {
  tadossi: "Pasada por Tadossi",
  cobrada: "Cobrada",
  pendiente: "Pendiente",
  impagada: "Impagada",
  regularizada: "Devuelta, cobrada después",
  anulada: "Anulada",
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
  args: { ahora: string; usuarioId: string; metodo: string },
): Transicion {
  const desde = estadoCuota(p);
  if (!esMetodoCobroManual(args.metodo)) return { ok: false, error: "Elige cómo se ha cobrado." };
  if (!puedeMarcarCobrada(desde)) {
    return { ok: false, error: `Una cuota ${ETIQUETA_ESTADO_CUOTA[desde].toLowerCase()} no se puede marcar como cobrada.` };
  }
  return {
    ok: true,
    desde,
    update: {
      status: "validated",
      collected_at: args.ahora,
      collected_by_user_id: args.usuarioId,
      validated_at: args.ahora,
      validated_by_user_id: args.usuarioId,
      cobrada_manual_metodo: args.metodo,
    },
  };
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
      fecha = p.validated_at ?? p.collected_at ?? p.created_at;
      quien = nombre(p.validated_by_user_id);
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
    periodo: p.periodo ?? (/(\d{4}-\d{2})/.exec(p.concept)?.[1] ?? null),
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
    if (f.estado === "tadossi" || f.estado === "cobrada" || f.estado === "regularizada") t.cobrado_cents += f.importe_cents;
    else if (f.estado === "pendiente") t.pendiente_cents += f.importe_cents;
    else if (f.estado === "impagada") {
      t.impagado_cents += f.importe_cents;
      t.impagadas += 1;
    }
  }
  return t;
}

/** Ordena de más reciente a más antiguo por periodo (y fecha de alta). */
export function ordenarHistorial<T extends { periodo: string | null; fecha: string | null }>(filas: T[]): T[] {
  return [...filas].sort((a, b) => {
    const pa = a.periodo ?? "";
    const pb = b.periodo ?? "";
    if (pa !== pb) return pa < pb ? 1 : -1;
    return (b.fecha ?? "").localeCompare(a.fecha ?? "");
  });
}
