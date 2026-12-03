/**
 * Reglas PURAS de los cobros del wallet (sin BD). Superauditoría 2026-12-03,
 * tanda 1 (dinero): I1, I2, I5, I6 y M4.
 */

const normalizar = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();

/**
 * I1 · ¿Es un movimiento de fianza? La fianza es un depósito que se devuelve,
 * no una venta: no se factura ni lleva IVA. Cubre «Fianza · …», «Devolución
 * fianza» y «Retención fianza (penalización)».
 */
export function esConceptoFianza(concepto: string | null | undefined): boolean {
  return normalizar(concepto).includes("fianza");
}

/** I2 · Cobro de la venta al contado (concepto que crea el contrato). */
export function esConceptoPagoContado(concepto: string | null | undefined): boolean {
  return normalizar(concepto).startsWith("pago contado");
}

/**
 * I5 · Solo se rechaza un cobro que está esperando confirmación (cobrado y
 * sin validar, o efectivo sin liquidar). Uno validado o liquidado ya es
 * dinero en caja: se corrige con una devolución, no rechazándolo. Uno sin
 * cobrar se cancela, no se rechaza.
 */
export const ESTADOS_WALLET_RECHAZABLES = ["collected", "pending_settlement"] as const;

export function motivoNoRechazable(estado: string): string | null {
  if ((ESTADOS_WALLET_RECHAZABLES as readonly string[]).includes(estado)) return null;
  if (estado === "validated" || estado === "settled") {
    return "Este cobro ya está validado o liquidado: no se puede rechazar. Si el dinero no llegó, registra la devolución.";
  }
  if (estado === "pending") return "Este cobro aún no se ha cobrado: cancélalo en vez de rechazarlo.";
  if (estado === "rejected") return "Este cobro ya está rechazado.";
  return `No se puede rechazar un cobro en estado ${estado}.`;
}

/**
 * I5 · Al rechazar un cobro, el pago del contrato que respaldaba vuelve a
 * deberse (pending) si estaba «cobrado pendiente de validar». Si ya estaba
 * validado por otro cobro, o cancelado, no se toca (null).
 */
export function estadoPagoContratoTrasRechazo(estadoPago: string | null | undefined): "pending" | null {
  return estadoPago === "collected_pending_validation" ? "pending" : null;
}

/**
 * I6 · Un cobro solo cuenta como pago de una factura cuando está validado
 * (banco) o liquidado (efectivo entregado). Antes se marcaba pagada la
 * factura con un cobro «cobrado · pendiente de banco».
 */
export function cobroConfirmado(estado: string): boolean {
  return estado === "validated" || estado === "settled";
}

/**
 * M4 · [decide] Quien cobró no puede validar ni liquidar su propio cobro,
 * salvo el administrador de la empresa (o superadmin), que es quien responde
 * de la caja y no tiene a nadie por encima en el CRM. El director comercial
 * sí cobra en la calle: su efectivo lo tiene que validar otra persona.
 */
export function motivoNoPuedeValidarPropio(args: {
  esAdmin: boolean;
  cobradorId: string | null;
  usuarioId: string;
}): string | null {
  if (args.esAdmin) return null;
  if (args.cobradorId && args.cobradorId === args.usuarioId) {
    return "No puedes validar ni liquidar un cobro que has hecho tú: tiene que hacerlo el administrador u otro director.";
  }
  return null;
}
