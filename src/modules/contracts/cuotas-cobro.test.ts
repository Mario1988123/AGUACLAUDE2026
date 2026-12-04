import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/invoices/cobros", () => ({ registrarCobroFactura: vi.fn(async () => undefined) }));

import { bdFalsa, filtro, type Op, type Respuesta } from "@/modules/gocardless/bd-falsa.test-util";
import { cobrarCuotaNucleo, type PagoLeido } from "./cuotas-cobro-servidor";

const AHORA = "2027-01-10T10:00:00.000Z";

const IMPAGADA: PagoLeido = {
  id: "cp1",
  contract_id: "k1",
  concept: "Cuota mensual · 2027-01",
  amount_cents: 3290,
  status: "rejected",
  periodo: "2027-01",
  wallet_entry_id: null,
  pasada_tadossi_at: "2027-01-01T06:00:00.000Z",
  impagada_at: "2027-01-05T10:00:00.000Z",
  collected_at: null,
  collected_by_user_id: null,
  validated_at: null,
  validated_by_user_id: null,
  cobrada_manual_metodo: null,
};

function bd(r: (op: Op) => Respuesta | undefined) {
  return bdFalsa((op) => r(op) ?? { data: null });
}

describe("cobrarCuotaNucleo (Mario 2026-12-04)", () => {
  it("impagada sin apunte cobrada en efectivo: reserva la cuota y crea UN apunte ya liquidado", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "contract_payments" && op.tipo === "update" && filtro(op, "eq", "status")) return { data: [{ id: "cp1" }] };
      if (op.tabla === "wallet_entries" && op.tipo === "select") return { data: [] };
      if (op.tabla === "contracts") return { data: { customer_id: "cli" } };
      if (op.tabla === "wallet_entries" && op.tipo === "insert") return { data: { id: "w1" } };
      return undefined;
    });
    const r = await cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "cash", ahora: AHORA });
    expect(r).toMatchObject({ ok: true, apunte: "crear", walletEntryId: "w1", desde: "impagada" });
    const reserva = ops.find((o) => o.tabla === "contract_payments" && o.tipo === "update" && filtro(o, "eq", "status") === "rejected");
    expect(reserva?.datos).toMatchObject({
      status: "validated",
      cobrada_manual_metodo: "cash",
      collected_by_user_id: "lara",
      validated_by_user_id: "lara",
      validated_at: AHORA,
    });
    expect(filtro(reserva!, "eq", "company_id")).toBe("e1");
    const inserts = ops.filter((o) => o.tabla === "wallet_entries" && o.tipo === "insert");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.datos).toMatchObject({
      company_id: "e1",
      contract_payment_id: "cp1",
      customer_id: "cli",
      amount_cents: 3290,
      method: "cash",
      status: "settled",
      settled_at: AHORA,
      validated_at: AHORA,
      validated_by_user_id: "lara",
    });
    const enlace = ops.find((o) => o.tabla === "contract_payments" && o.tipo === "update" && (o.datos as { wallet_entry_id?: string }).wallet_entry_id);
    expect(enlace?.datos).toEqual({ wallet_entry_id: "w1" });
  });

  it("segundo clic: la cuota ya cambió → error y NINGÚN apunte", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "contract_payments" && op.tipo === "update") return { data: [] };
      return undefined;
    });
    await expect(
      cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "bizum", ahora: AHORA }),
    ).rejects.toThrow(/ha cambiado/);
    expect(ops.some((o) => o.tabla === "wallet_entries" && o.tipo === "insert")).toBe(false);
  });

  it("apunte vivo del mismo pago (enlace roto): se reutiliza, no se duplica", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "contract_payments" && op.tipo === "update") return { data: [{ id: "cp1" }] };
      if (op.tabla === "wallet_entries" && op.tipo === "select") return { data: [{ id: "w0", status: "pending" }] };
      return undefined;
    });
    const r = await cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "card", ahora: AHORA });
    expect(r).toMatchObject({ ok: true, walletEntryId: "w0" });
    expect(ops.some((o) => o.tabla === "wallet_entries" && o.tipo === "insert")).toBe(false);
    const upd = ops.find((o) => o.tabla === "wallet_entries" && o.tipo === "update");
    expect(upd?.datos).toMatchObject({ status: "validated", method: "card", validated_by_user_id: "lara" });
    expect(filtro(upd!, "eq", "status")).toBe("pending");
  });

  it("si no se puede crear el apunte, la cuota vuelve a como estaba", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "contract_payments" && op.tipo === "update") return { data: [{ id: "cp1" }] };
      if (op.tabla === "wallet_entries" && op.tipo === "select") return { data: [] };
      if (op.tabla === "wallet_entries" && op.tipo === "insert") return { error: { message: "fallo" } };
      return undefined;
    });
    await expect(
      cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "transfer", ahora: AHORA }),
    ).rejects.toThrow(/queda como estaba/);
    const vuelta = ops.filter((o) => o.tabla === "contract_payments" && o.tipo === "update").at(-1)!;
    expect(vuelta.datos).toMatchObject({ status: "rejected", cobrada_manual_metodo: null });
    expect(filtro(vuelta, "eq", "status")).toBe("validated");
  });

  it("apunte rechazado (contrato por transferencia): se valida ese, sin apunte nuevo", async () => {
    const p = { ...IMPAGADA, wallet_entry_id: "w9" };
    const { db, ops } = bd((op) => {
      if (op.tabla === "wallet_entries" && op.tipo === "select")
        return { data: { id: "w9", status: "rejected", invoice_id: null, amount_cents: 3290, concept: "Cuota" } };
      if (op.tipo === "update") return { data: [{ id: "x" }] };
      return undefined;
    });
    const r = await cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p, metodo: "transfer", ahora: AHORA });
    expect(r).toMatchObject({ ok: true, apunte: "reutilizar", walletEntryId: "w9" });
    expect(ops.some((o) => o.tabla === "wallet_entries" && o.tipo === "insert")).toBe(false);
    const cp = ops.find((o) => o.tabla === "contract_payments" && o.tipo === "update");
    expect(cp?.datos).toMatchObject({ status: "validated" });
  });

  it("con fecha de cobro atrasada, la cuota y el apunte llevan esa fecha (no la de hoy)", async () => {
    const FECHA = "2026-12-20T12:00:00.000Z";
    const { db, ops } = bd((op) => {
      if (op.tabla === "contract_payments" && op.tipo === "update") return { data: [{ id: "cp1" }] };
      if (op.tabla === "wallet_entries" && op.tipo === "select") return { data: [] };
      if (op.tabla === "contracts") return { data: { customer_id: "cli" } };
      if (op.tabla === "wallet_entries" && op.tipo === "insert") return { data: { id: "w2" } };
      return undefined;
    });
    const r = await cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "transfer", ahora: AHORA, fechaCobro: FECHA });
    expect(r.ok).toBe(true);
    const ins = ops.find((o) => o.tabla === "wallet_entries" && o.tipo === "insert")!;
    expect(ins.datos).toMatchObject({ status: "validated", collected_at: FECHA, validated_at: FECHA, settled_at: null });
    const reserva = ops.find((o) => o.tabla === "contract_payments" && o.tipo === "update")!;
    expect(reserva.datos).toMatchObject({ status: "validated", collected_at: FECHA, validated_at: FECHA });
  });

  it("domiciliación (nuevo cargo): sin apunte de cartera", async () => {
    const { db, ops } = bd((op) => (op.tipo === "update" ? { data: [{ id: "cp1" }] } : undefined));
    const r = await cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "direct_debit", ahora: AHORA });
    expect(r).toMatchObject({ ok: true, apunte: "ninguno" });
    // Solo se mira si hay un cobro sin validar; ni se crea ni se toca apunte.
    expect(ops.some((o) => o.tabla === "wallet_entries" && o.tipo !== "select")).toBe(false);
  });

  it("una cuota pasada por Tadossi no se cobra a mano", async () => {
    const { db, ops } = bd(() => undefined);
    const r = await cobrarCuotaNucleo({
      admin: db,
      companyId: "e1",
      usuarioId: "lara",
      p: { ...IMPAGADA, status: "validated", impagada_at: null },
      metodo: "cash",
      ahora: AHORA,
    });
    expect(r.ok).toBe(false);
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
  });

  it("cobro de un técnico sin validar en la cartera → bloquea con su nombre, sin tocar la cuota ni crear apunte", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "wallet_entries" && op.tipo === "select" && filtro(op, "eq", "contract_payment_id") === "cp1")
        return { data: [{ id: "wt", status: "collected", collected_by_user_id: "fer" }] };
      if (op.tabla === "user_profiles") return { data: { full_name: "Fernando", display_name: "Fer" } };
      return undefined;
    });
    const r = await cobrarCuotaNucleo({ admin: db, companyId: "e1", usuarioId: "lara", p: IMPAGADA, metodo: "transfer", ahora: AHORA });
    expect(r).toEqual({
      ok: false,
      error: "Hay un cobro de Fer pendiente de validar en la cartera; valídalo primero.",
    });
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
    const busca = ops.find((o) => o.tabla === "wallet_entries" && filtro(o, "eq", "contract_payment_id") === "cp1")!;
    expect(filtro(busca, "eq", "company_id")).toBe("e1");
    expect(filtro(busca, "in", "status")).toEqual(["collected", "pending_settlement"]);
    expect(filtro(ops.find((o) => o.tabla === "user_profiles")!, "eq", "company_id")).toBe("e1");
  });

  it("el apunte enlazado está pendiente de liquidar (efectivo de un comercial) → también bloquea", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "wallet_entries" && op.tipo === "select" && filtro(op, "eq", "id") === "wc")
        return { data: [{ id: "wc", status: "pending_settlement", collected_by_user_id: null }] };
      if (op.tabla === "wallet_entries" && op.tipo === "select") return { data: [] };
      return undefined;
    });
    const r = await cobrarCuotaNucleo({
      admin: db,
      companyId: "e1",
      usuarioId: "lara",
      p: { ...IMPAGADA, wallet_entry_id: "wc" },
      metodo: "cash",
      ahora: AHORA,
    });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/un técnico o comercial pendiente de validar/) });
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
  });
});
