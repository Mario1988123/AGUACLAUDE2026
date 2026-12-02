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
export function cobroGestionado(p: { status: string; moment: string | null; method: string }): boolean {
  return p.status !== "pending" || p.moment === "on_installation" || p.method === "direct_debit";
}
