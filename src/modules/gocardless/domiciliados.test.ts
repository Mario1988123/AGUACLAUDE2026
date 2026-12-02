import { describe, expect, it } from "vitest";
import { clasificarDomiciliados, type PagoDomiciliado } from "./domiciliados";

const pago = (id: string, customer_id: string): PagoDomiciliado => ({
  id,
  concept: "Fianza",
  amount_cents: 7900,
  moment: "on_signature",
  created_at: "2026-12-01",
  contract_id: `k-${id}`,
  contract_reference: null,
  customer_id,
  customer_name: "Cliente",
});

describe("clasificarDomiciliados", () => {
  const mandatos = new Map([["c1", [{ id: "m1", label: "Banco · ****1234", status: "active" }]]]);

  it("con autorización firmada va a «por cobrar»; sin ella, a «sin autorización»", () => {
    const r = clasificarDomiciliados([pago("a", "c1"), pago("b", "c2")], mandatos, new Map());
    expect(r.porCobrar.map((p) => p.id)).toEqual(["a"]);
    expect(r.porCobrar[0]!.mandatos).toHaveLength(1);
    expect(r.porCobrar[0]!.cargoVivo).toBeNull();
    expect(r.sinAutorizacion.map((p) => p.id)).toEqual(["b"]);
  });

  it("si ya hay un cargo vivo, lo dice (y la pantalla no ofrece cobrar otra vez)", () => {
    const r = clasificarDomiciliados([pago("a", "c1")], mandatos, new Map([["a", "submitted"]]));
    expect(r.porCobrar[0]!.cargoVivo).toBe("submitted");
  });
});
