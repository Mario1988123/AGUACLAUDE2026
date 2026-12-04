/**
 * Campos que se escriben al cobrar (o editar el cobro de) un pago de contrato,
 * en el propio pago y en su apunte del wallet. Sin BD, para poder probarlo.
 *
 * Auditoría 2026-12-03 (tanda 1, M2): editar un cobro ya hecho (cambiar el
 * método) NO es un cobro nuevo. Se conserva quién y cuándo cobró, y un apunte
 * ya validado o liquidado no retrocede a «pendiente de liquidar».
 */

/** Estado del apunte según el método: el efectivo queda por liquidar. */
export function estadoApuntePorMetodo(metodo: string): "pending_settlement" | "collected" {
  return metodo === "cash" ? "pending_settlement" : "collected";
}

/** Estados del apunte que una edición del método no debe tocar. */
const ESTADOS_APUNTE_FIRMES = new Set(["validated", "settled"]);
/** Estados del apunte muertos: si se reutiliza, se trata como cobro nuevo. */
const ESTADOS_APUNTE_MUERTOS = new Set(["cancelled", "rejected"]);

export function camposPagoAlCobrar(input: {
  estadoPago: string;
  metodo: string;
  momento: string | null;
  usuarioId: string;
  ahora: string;
}): Record<string, unknown> {
  const esEdicion = input.estadoPago !== "pending";
  const campos: Record<string, unknown> = {
    status: input.estadoPago === "validated" ? "validated" : "collected_pending_validation",
    method: input.metodo,
    // Se conserva el momento original (p. ej. on_installation); solo el
    // legado sin momento cae a on_signature.
    moment: input.momento ?? "on_signature",
  };
  if (!esEdicion) {
    campos.collected_at = input.ahora;
    campos.collected_by_user_id = input.usuarioId;
  }
  return campos;
}

/**
 * Apunte de cartera de un cobro que registra la ADMINISTRACIÓN desde el
 * historial de pagos (Mario 2026-12-04): nace ya validado, sin pasar por
 * /wallet. Efectivo → «Liquidado al admin» (settled); el resto → «Confirmado
 * en banco» (validated). Todas las fechas son la del cobro real, para que
 * los informes de caja y cartera lo cuenten en su mes.
 */
export function camposApunteValidadoPorAdmin(input: {
  metodo: string;
  usuarioId: string;
  /** Instante real del cobro (ISO). */
  cuando: string;
}): Record<string, unknown> {
  const efectivo = input.metodo === "cash";
  return {
    method: input.metodo,
    status: efectivo ? "settled" : "validated",
    collected_by_user_id: input.usuarioId,
    collected_at: input.cuando,
    validated_by_user_id: input.usuarioId,
    validated_at: input.cuando,
    settled_at: efectivo ? input.cuando : null,
    rejected_reason: null,
  };
}

export function camposApunteAlCobrar(input: {
  estadoPago: string;
  /** Estado actual del apunte que se reutiliza; null si no hay apunte. */
  estadoApunte: string | null;
  metodo: string;
  usuarioId: string;
  ahora: string;
}): Record<string, unknown> {
  const esEdicion = input.estadoPago !== "pending";
  const apunteVivo = input.estadoApunte !== null && !ESTADOS_APUNTE_MUERTOS.has(input.estadoApunte);
  if (esEdicion && apunteVivo) {
    const campos: Record<string, unknown> = { method: input.metodo };
    if (!ESTADOS_APUNTE_FIRMES.has(input.estadoApunte!)) {
      campos.status = estadoApuntePorMetodo(input.metodo);
    }
    return campos;
  }
  return {
    method: input.metodo,
    status: estadoApuntePorMetodo(input.metodo),
    collected_by_user_id: input.usuarioId,
    collected_at: input.ahora,
  };
}

// ---------------------------------------------------------------------------
// Cobros de técnico/comercial SIN validar (Mario 2026-12-04)
// ---------------------------------------------------------------------------

/** Estados de un apunte con dinero cobrado por alguien y aún sin validar. */
export const ESTADOS_APUNTE_SIN_VALIDAR = ["collected", "pending_settlement"] as const;

/** Primer apunte cobrado y pendiente de validar (null si no hay). */
export function apunteSinValidar<T extends { status: string }>(apuntes: T[]): T | null {
  return apuntes.find((w) => (ESTADOS_APUNTE_SIN_VALIDAR as readonly string[]).includes(w.status)) ?? null;
}

/** Mensaje que bloquea marcar cobrada / vincular un cobro manual. */
export function errorCobroSinValidar(persona: string | null): string {
  return `Hay un cobro de ${persona || "un técnico o comercial"} pendiente de validar en la cartera; valídalo primero.`;
}
