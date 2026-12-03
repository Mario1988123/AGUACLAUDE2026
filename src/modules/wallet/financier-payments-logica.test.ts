import { describe, expect, it } from "vitest";
import { confirmarPagoFinancieraSchema, liberarReservaSchema } from "./financier-payments-logica";

const ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("M7 · pagos de financiera", () => {
  it("acepta un pago válido", () => {
    expect(
      confirmarPagoFinancieraSchema.safeParse({ contract_id: ID, paid_at: "2026-12-03", paid_amount_cents: 150000 }).success,
    ).toBe(true);
    expect(liberarReservaSchema.safeParse({ contract_id: ID, paid_at: "2026-12-03", paid_amount_cents: 1 }).success).toBe(true);
  });
  it("rechaza importes negativos, cero o con decimales", () => {
    for (const paid_amount_cents of [-100, 0, 12.5, Number.NaN]) {
      expect(confirmarPagoFinancieraSchema.safeParse({ contract_id: ID, paid_at: "2026-12-03", paid_amount_cents }).success).toBe(
        false,
      );
      expect(liberarReservaSchema.safeParse({ contract_id: ID, paid_at: "2026-12-03", paid_amount_cents }).success).toBe(false);
    }
  });
  it("rechaza fechas y contratos no válidos", () => {
    expect(confirmarPagoFinancieraSchema.safeParse({ contract_id: ID, paid_at: "ayer", paid_amount_cents: 100 }).success).toBe(false);
    expect(confirmarPagoFinancieraSchema.safeParse({ contract_id: "x", paid_at: "2026-12-03", paid_amount_cents: 100 }).success).toBe(
      false,
    );
  });
});
