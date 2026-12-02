import { describe, expect, it } from "vitest";
import {
  MENSAJE_CARGO_GC_VIVO,
  MENSAJE_EN_REMESA,
  contarCargosGcVivos,
  filasTocadas,
  idsConCargoGcVivo,
  motivoBloqueoCargoGc,
  motivoBloqueoCobroManual,
  sinCargoGcVivo,
} from "./guardas-doble-cobro";
import { ESTADOS_GC_VIVOS } from "./estados";
import { bdFalsa, filtro } from "./bd-falsa.test-util";

describe("guarda 1 · cobro a mano", () => {
  it("caso normal (sin remesa ni cargo vivo): se puede cobrar", () => {
    expect(motivoBloqueoCobroManual({ sepa_batch_id: null }, 0)).toBeNull();
  });
  it("en una remesa: bloqueado", () => {
    expect(motivoBloqueoCobroManual({ sepa_batch_id: "b1" }, 0)).toBe(MENSAJE_EN_REMESA);
  });
  it("con un cargo de GoCardless vivo: bloqueado", () => {
    expect(motivoBloqueoCobroManual({ sepa_batch_id: null }, 1)).toBe(MENSAJE_CARGO_GC_VIVO);
  });
});

describe("guarda 1 · lectura de cargos vivos", () => {
  it("cuenta solo los vivos del pago y de la empresa", async () => {
    const { db, ops } = bdFalsa(() => ({ count: 2 }));
    expect(await contarCargosGcVivos(db, "co", "cp")).toBe(2);
    expect(ops[0]!.tabla).toBe("gocardless_payments");
    expect(filtro(ops[0]!, "eq", "company_id")).toBe("co");
    expect(filtro(ops[0]!, "eq", "contract_payment_id")).toBe("cp");
    expect(filtro(ops[0]!, "in", "status")).toEqual([...ESTADOS_GC_VIVOS]);
  });
  it("falla cerrado: un error de lectura no deja cobrar", async () => {
    const { db } = bdFalsa(() => ({ error: { message: "caído" } }));
    await expect(contarCargosGcVivos(db, "co", "cp")).rejects.toThrow(/GoCardless/);
  });
  it("sin cargos: 0", async () => {
    const { db } = bdFalsa(() => ({ count: 0 }));
    expect(await contarCargosGcVivos(db, "co", "cp")).toBe(0);
  });
});

describe("guarda 2 · update condicional", () => {
  it("cuenta filas tocadas y propaga el error", () => {
    expect(filasTocadas({ data: [{ id: "x" }], error: null })).toBe(1);
    expect(filasTocadas({ data: [], error: null })).toBe(0);
    expect(filasTocadas({ data: null, error: null })).toBe(0);
    expect(() => filasTocadas({ data: null, error: { message: "mal" } })).toThrow("mal");
  });
});

describe("guarda 3 · la remesa excluye pagos con cargo GoCardless vivo", () => {
  it("quita solo los que tienen cargo vivo", () => {
    const pagos = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(sinCargoGcVivo(pagos, new Set(["b"])).map((p) => p.id)).toEqual(["a", "c"]);
    expect(sinCargoGcVivo(pagos, new Set()).map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
  it("lee por tramos de 150 y solo estados vivos", async () => {
    const ids = Array.from({ length: 160 }, (_, i) => `p${i}`);
    const { db, ops } = bdFalsa((op) => {
      const tramo = filtro(op, "in", "contract_payment_id") as string[];
      return { data: tramo.includes("p155") ? [{ contract_payment_id: "p155" }] : [] };
    });
    const vivos = await idsConCargoGcVivo(db, "co", ids);
    expect([...vivos]).toEqual(["p155"]);
    expect(ops).toHaveLength(2);
    expect(filtro(ops[0]!, "in", "status")).toEqual([...ESTADOS_GC_VIVOS]);
  });
  it("sin pagos no consulta nada", async () => {
    const { db, ops } = bdFalsa(() => ({ data: [] }));
    expect((await idsConCargoGcVivo(db, "co", [])).size).toBe(0);
    expect(ops).toHaveLength(0);
  });
  it("falla cerrado", async () => {
    const { db } = bdFalsa(() => ({ error: { message: "caído" } }));
    await expect(idsConCargoGcVivo(db, "co", ["a"])).rejects.toThrow();
  });
});

describe("guarda 4 · cargo GoCardless de un pago en remesa", () => {
  it("caso normal: pendiente y fuera de remesa, se puede", () => {
    expect(motivoBloqueoCargoGc({ status: "pending", sepa_batch_id: null })).toBeNull();
  });
  it("no pendiente: el mismo mensaje de antes", () => {
    expect(motivoBloqueoCargoGc({ status: "validated", sepa_batch_id: null })).toBe(
      "Ese pago no está pendiente (estado: validated)",
    );
  });
  it("en remesa: bloqueado", () => {
    expect(motivoBloqueoCargoGc({ status: "pending", sepa_batch_id: "b1" })).toMatch(/remesa/);
  });
});
