/**
 * Lógica pura de `CollectInline` (cobro dentro de «Completar contrato» y de
 * la instalación). Guarda 7 del plan de domiciliación: un pago domiciliado
 * (pendiente con `direct_debit`) se enseña como tal; el técnico puede
 * cobrarlo en mano si el cliente lo prefiere y entonces deja de estarlo.
 */

export type MetodoInline = "cash" | "card" | "bizum" | "transfer";

const METODOS: readonly string[] = ["cash", "card", "bizum", "transfer"];

export const TEXTO_DOMICILIADO_INLINE = "Domiciliado · lo cobra administración";

/** Pendiente y domiciliado: no hace falta cobrarlo en la visita. */
export function esPagoDomiciliado(status: string, method: string | undefined | null): boolean {
  return status === "pending" && method === "direct_debit";
}

/**
 * Método con el que se abre el panel. Antes un `direct_debit` (o cualquier
 * otro fuera de los cuatro) se mandaba tal cual a la acción; ahora cae a
 * efectivo.
 */
export function metodoInicialInline(defaultMethod: string | undefined | null): MetodoInline {
  return defaultMethod && METODOS.includes(defaultMethod) ? (defaultMethod as MetodoInline) : "cash";
}
