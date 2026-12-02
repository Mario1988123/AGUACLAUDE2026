import { describe, expect, it } from "vitest";
import { NOTA_CARGO_GC, apunteWalletDelCargo, type DatosApunteCargo } from "./wallet-del-cargo";
import { bdFalsa, filtro, type Op } from "./bd-falsa.test-util";

const datos = (over: Partial<DatosApunteCargo> = {}): DatosApunteCargo => ({
  companyId: "co",
  customerId: "cu",
  contractId: "k",
  contractPaymentId: "cp",
  invoiceId: null,
  concepto: "Fianza · K-1",
  importeCents: 7900,
  userId: "u",
  ahora: "2026-12-02T10:00:00Z",
  ...over,
});

/** Respuestas: apunte vivo (o no) con su estado; el insert devuelve "nuevo". */
function escenario(vivo: { id: string; status: string } | null, updateToca = true) {
  return bdFalsa((op: Op) => {
    if (op.tabla !== "wallet_entries") return {};
    if (op.tipo === "insert") return { data: { id: "nuevo" } };
    if (op.tipo === "update") return { data: updateToca ? [{ id: vivo?.id }] : [] };
    // select: la búsqueda de findLive (con neq status) o la relectura por id
    if (filtro(op, "neq", "status") !== undefined) return { data: vivo ? { id: vivo.id } : null };
    return { data: vivo };
  });
}

describe("guarda 6 · un solo apunte de wallet por pago cobrado por GoCardless", () => {
  it("reutiliza el apunte pendiente que se creó al firmar (antes insertaba otro)", async () => {
    const { db, ops } = escenario({ id: "firma", status: "pending" });
    expect(await apunteWalletDelCargo(db, datos())).toBe("firma");
    expect(ops.some((o) => o.tipo === "insert")).toBe(false);
    const upd = ops.find((o) => o.tipo === "update")!;
    expect(upd.datos).toMatchObject({ method: "direct_debit", status: "pending", amount_cents: 7900, notes: NOTA_CARGO_GC });
    expect(filtro(upd, "eq", "status")).toBe("pending");
  });

  it("ata la factura si el cargo la trae", async () => {
    const { db, ops } = escenario({ id: "firma", status: "pending" });
    await apunteWalletDelCargo(db, datos({ invoiceId: "f1" }));
    expect((ops.find((o) => o.tipo === "update")!.datos as Record<string, unknown>).invoice_id).toBe("f1");
  });

  it("sin apunte vivo: inserta como antes", async () => {
    const { db, ops } = escenario(null);
    expect(await apunteWalletDelCargo(db, datos())).toBe("nuevo");
    expect(ops.find((o) => o.tipo === "insert")!.datos).toMatchObject({
      contract_payment_id: "cp",
      method: "direct_debit",
      status: "pending",
      notes: NOTA_CARGO_GC,
    });
  });

  it("apunte vivo que ya no está pendiente (cobrado): no se pisa, inserta", async () => {
    const { db, ops } = escenario({ id: "cobrado", status: "collected" });
    expect(await apunteWalletDelCargo(db, datos())).toBe("nuevo");
    expect(ops.some((o) => o.tipo === "update")).toBe(false);
  });

  it("si el apunte cambió entre medias (update a 0 filas), inserta", async () => {
    const { db } = escenario({ id: "firma", status: "pending" }, false);
    expect(await apunteWalletDelCargo(db, datos())).toBe("nuevo");
  });

  it("cargo sin pago de contrato (factura suelta): inserta sin buscar", async () => {
    const { db, ops } = escenario({ id: "firma", status: "pending" });
    expect(await apunteWalletDelCargo(db, datos({ contractPaymentId: null, invoiceId: "f1" }))).toBe("nuevo");
    expect(ops).toHaveLength(1);
  });
});
