import { describe, expect, it } from "vitest";
import { esPagoDomiciliado, metodoInicialInline } from "./cobro-inline-logica";

describe("guarda 7 · CollectInline con pagos domiciliados", () => {
  it("solo pendiente + direct_debit es domiciliado", () => {
    expect(esPagoDomiciliado("pending", "direct_debit")).toBe(true);
    expect(esPagoDomiciliado("pending", "cash")).toBe(false);
    expect(esPagoDomiciliado("collected_pending_validation", "direct_debit")).toBe(false);
    expect(esPagoDomiciliado("pending", undefined)).toBe(false);
  });
  it("caso normal: el método de la fila se respeta", () => {
    for (const m of ["cash", "card", "bizum", "transfer"]) expect(metodoInicialInline(m)).toBe(m);
  });
  it("direct_debit (u otro) ya no se manda a la acción: cae a efectivo", () => {
    expect(metodoInicialInline("direct_debit")).toBe("cash");
    expect(metodoInicialInline(undefined)).toBe("cash");
  });
});
