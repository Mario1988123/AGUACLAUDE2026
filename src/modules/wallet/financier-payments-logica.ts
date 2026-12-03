import { z } from "zod";

/**
 * Validación PURA de los pagos de financiera (M7, superauditoría 2026-12-03).
 * Antes no había esquema: se aceptaban importes negativos o con decimales, un
 * doble clic sumaba la reserva dos veces y se podía reescribir un pago ya
 * confirmado.
 */

const IMPORTE_MAXIMO_CENTS = 100_000_000; // 1.000.000 €

const zImporte = z
  .number({ invalid_type_error: "Importe no válido" })
  .int("El importe va en céntimos enteros")
  .positive("El importe tiene que ser mayor que cero")
  .max(IMPORTE_MAXIMO_CENTS, "El importe no parece correcto");

const zFecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}/, "Fecha no válida")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Fecha no válida");

export const confirmarPagoFinancieraSchema = z.object({
  contract_id: z.string().uuid("Contrato no válido"),
  paid_at: zFecha,
  paid_amount_cents: zImporte,
  has_reserve_pending: z.boolean().optional(),
});

export const liberarReservaSchema = z.object({
  contract_id: z.string().uuid("Contrato no válido"),
  paid_at: zFecha,
  paid_amount_cents: zImporte,
});

/** Solo se confirma el pago de la financiera desde «pendiente». */
export const ESTADO_PAGO_FINANCIERA_CONFIRMABLE = "pending";
/** Solo se libera la reserva desde «reserva pendiente». */
export const ESTADO_RESERVA_PENDIENTE = "reserve_pending";
