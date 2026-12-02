/**
 * Paso 3 «Cobros» del asistente de instalación: ¿está gestionado cada pago?
 * Aceptamos:
 *   - status != "pending" (cobrado / validado / pago "ahora")
 *   - O moment === "on_installation" (diferido a este momento o marcado como
 *     "en oficina" — vía at_office reusa este moment).
 *   - O method === "direct_debit" (domiciliado: lo cobra administración por
 *     GoCardless; guarda 7 del plan de domiciliación). El técnico puede
 *     cobrarlo en mano igualmente si el cliente lo prefiere.
 */
export function cobroGestionado(p: {
  status: string;
  moment: string | null;
  method: string;
  /** Dejado para la oficina en un cierre (2026-12-02): también gestionado. */
  cobrar_en_oficina?: boolean | null;
}): boolean {
  return (
    p.status !== "pending" ||
    p.moment === "on_installation" ||
    p.method === "direct_debit" ||
    !!p.cobrar_en_oficina
  );
}

/**
 * Al «Completar instalación» (respuestas 1 y 2 de Mario, 2026-12-02): ¿este
 * pago se queda sin cobrar? Pendiente de verdad: ni cobrado, ni domiciliado
 * (lo cobra el banco), ni cuota periódica (la factura el cron), ni importe
 * cero o devolución, ni dejado ya para la oficina. Ojo: un pago «al
 * instalar» pendiente SÍ cuenta (es justo lo que había que cobrar hoy).
 */
export type PagoCierre = {
  id: string;
  status: string;
  method: string;
  moment: string | null;
  amount_cents: number;
  cobrar_en_oficina?: boolean | null;
};

export function pagoSinCobrarAlCerrar(p: PagoCierre): boolean {
  return (
    p.status === "pending" &&
    p.method !== "direct_debit" &&
    p.moment !== "periodic" &&
    p.amount_cents > 0 &&
    !p.cobrar_en_oficina
  );
}

/**
 * Lo que falta por cobrar al cerrar y lo que queda tras dejar `enOficina`
 * para la oficina. El cierre solo pasa si `restantes` está vacío.
 */
export function cobrosPendientesAlCerrar<T extends PagoCierre>(
  pagos: T[],
  enOficina: Iterable<string> = [],
): { pendientes: T[]; restantes: T[]; centsPendientes: number } {
  const oficina = new Set(enOficina);
  const pendientes = pagos.filter(pagoSinCobrarAlCerrar);
  return {
    pendientes,
    restantes: pendientes.filter((p) => !oficina.has(p.id)),
    centsPendientes: pendientes.reduce((s, p) => s + p.amount_cents, 0),
  };
}

/** «12,50 €» para el diálogo y el aviso a la oficina. */
export function eurosCierre(cents: number): string {
  return `${(cents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}
