import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { bdFalsa, filtro, type Op, type Respuesta } from "@/modules/gocardless/bd-falsa.test-util";
import { totalesHistorial } from "@/modules/invoices/cuotas-estado";
import {
  camposCobroFinanciera,
  decidirCobroFinanciera,
  filaCobroFinanciera,
  validarCobroFinanciera,
  type ContratoCobroFinanciera,
} from "./cobro-financiera";
import { registrarCobroFinancieraNucleo } from "./cobro-financiera-servidor";

const HOY = "2026-12-04";
const dia = (iso: string) => iso.slice(0, 10);

const RENTING: ContratoCobroFinanciera = {
  plan_type: "renting",
  financier_id: "f1",
  signed_at: "2026-11-20T10:00:00.000Z",
  payment_state: "pending",
  financier_paid_at: null,
  financier_paid_amount_cents: null,
};

describe("cobro de la financiera: validación (Mario 2026-12-04)", () => {
  it("acepta importe y fecha correctos", () => {
    expect(validarCobroFinanciera({ importeCents: 150000, fecha: "2026-12-01" }, HOY)).toEqual({
      ok: true,
      importeCents: 150000,
      fecha: "2026-12-01",
      reservaPendiente: false,
    });
    expect(validarCobroFinanciera({ importeCents: 1, fecha: HOY, reservaPendiente: true }, HOY)).toMatchObject({ reservaPendiente: true });
  });

  it("rechaza importes y fechas malos", () => {
    expect(validarCobroFinanciera({ importeCents: 0, fecha: HOY }, HOY).ok).toBe(false);
    expect(validarCobroFinanciera({ importeCents: 10.5, fecha: HOY }, HOY).ok).toBe(false);
    expect(validarCobroFinanciera({ importeCents: 100_000_001, fecha: HOY }, HOY).ok).toBe(false);
    expect(validarCobroFinanciera({ importeCents: 100, fecha: "2026-12-05" }, HOY).ok).toBe(false);
    expect(validarCobroFinanciera({ importeCents: 100, fecha: "2026-02-30" }, HOY).ok).toBe(false);
    expect(validarCobroFinanciera({ importeCents: 100, fecha: "2024-01-01" }, HOY).ok).toBe(false);
    expect(validarCobroFinanciera({ importeCents: 100, fecha: "" }, HOY).ok).toBe(false);
  });
});

describe("cobro de la financiera: decisión", () => {
  const v = { importeCents: 150000, fecha: "2026-12-01" };

  it("pendiente → registrar", () => {
    expect(decidirCobroFinanciera(RENTING, v, dia)).toEqual({ accion: "registrar" });
  });

  it("mismo cobro ya registrado → repetido (dos clics = uno)", () => {
    const pagado = { ...RENTING, payment_state: "paid_financier", financier_paid_at: "2026-12-01T12:00:00.000Z", financier_paid_amount_cents: 150000 };
    expect(decidirCobroFinanciera(pagado, v, dia)).toEqual({ accion: "repetido" });
    expect(decidirCobroFinanciera({ ...pagado, payment_state: "reserve_pending" }, v, dia)).toEqual({ accion: "repetido" });
  });

  it("otro cobro ya registrado → error, no se pisa", () => {
    const pagado = { ...RENTING, payment_state: "paid_financier", financier_paid_at: "2026-11-30T12:00:00.000Z", financier_paid_amount_cents: 150000 };
    expect(decidirCobroFinanciera(pagado, v, dia)).toMatchObject({ error: expect.stringMatching(/ya está registrado/) });
  });

  it("solo renting, con financiera y firmado", () => {
    expect(decidirCobroFinanciera({ ...RENTING, plan_type: "rental" }, v, dia)).toHaveProperty("error");
    expect(decidirCobroFinanciera({ ...RENTING, financier_id: null }, v, dia)).toHaveProperty("error");
    expect(decidirCobroFinanciera({ ...RENTING, signed_at: null }, v, dia)).toHaveProperty("error");
    expect(decidirCobroFinanciera({ ...RENTING, payment_state: "paid_customer" }, v, dia)).toHaveProperty("error");
  });

  it("campos: pagado por la financiera o reserva retenida", () => {
    expect(camposCobroFinanciera({ importeCents: 5, reservaPendiente: false }, "X")).toEqual({
      payment_state: "paid_financier",
      financier_paid_at: "X",
      financier_paid_amount_cents: 5,
    });
    expect(camposCobroFinanciera({ importeCents: 5, reservaPendiente: true }, "X").payment_state).toBe("reserve_pending");
  });
});

describe("cobro de la financiera: historial", () => {
  it("fila «Cobrado por financiera» que suma como cobrado; nada si aún no ha pagado", () => {
    const fila = filaCobroFinanciera(
      { id: "k1", payment_state: "paid_financier", financier_paid_at: "2026-12-01T12:00:00.000Z", financier_paid_amount_cents: 150000 },
      { financiera: "Grenke", quien: "Lara" },
    );
    expect(fila).toMatchObject({
      id: "financiera-k1",
      estado: "financiera",
      concepto: "Cobro de la financiera (Grenke)",
      importe_cents: 150000,
      quien: "Lara",
      periodo: null,
    });
    expect(totalesHistorial([fila!]).cobrado_cents).toBe(150000);
    expect(
      filaCobroFinanciera({ id: "k1", payment_state: "pending", financier_paid_at: null, financier_paid_amount_cents: null }, { financiera: null, quien: null }),
    ).toBeNull();
  });
});

describe("registrarCobroFinancieraNucleo", () => {
  const BASE = {
    companyId: "e1",
    contractId: "k1",
    usuarioId: "lara",
    importeCents: 150000,
    fecha: "2026-12-01",
    cuando: "2026-12-01T12:00:00.000Z",
    reservaPendiente: false,
  };
  const bd = (r: (op: Op) => Respuesta | undefined) => bdFalsa((op) => r(op) ?? { data: null });

  it("registra: update condicionado a pendiente, con company_id, y UN evento", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "contracts" && op.tipo === "select") return { data: { id: "k1", ...RENTING } };
      if (op.tabla === "contracts" && op.tipo === "update") return { data: [{ id: "k1" }] };
      return undefined;
    });
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toEqual({ ok: true, repetido: false });
    const upd = ops.find((o) => o.tabla === "contracts" && o.tipo === "update")!;
    expect(upd.datos).toEqual({
      payment_state: "paid_financier",
      financier_paid_at: "2026-12-01T12:00:00.000Z",
      financier_paid_amount_cents: 150000,
    });
    expect(filtro(upd, "eq", "company_id")).toBe("e1");
    expect(filtro(upd, "eq", "payment_state")).toBe("pending");
    const eventos = ops.filter((o) => o.tabla === "events" && o.tipo === "insert");
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.datos).toMatchObject({ company_id: "e1", kind: "contract.financier_paid", subject_id: "k1", actor_user_id: "lara" });
  });

  it("segundo clic con el mismo cobro: repetido, sin update ni evento", async () => {
    const { db, ops } = bd((op) => {
      if (op.tabla === "contracts" && op.tipo === "select")
        return {
          data: {
            id: "k1",
            ...RENTING,
            payment_state: "paid_financier",
            financier_paid_at: "2026-12-01T12:00:00.000Z",
            financier_paid_amount_cents: 150000,
          },
        };
      return undefined;
    });
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toEqual({ ok: true, repetido: true });
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
  });

  it("carrera: el update no toca nada y otro clic ya lo registró igual → repetido, sin evento", async () => {
    let lecturas = 0;
    const { db, ops } = bd((op) => {
      if (op.tabla === "contracts" && op.tipo === "select") {
        lecturas += 1;
        return lecturas === 1
          ? { data: { id: "k1", ...RENTING } }
          : {
              data: {
                id: "k1",
                ...RENTING,
                payment_state: "paid_financier",
                financier_paid_at: "2026-12-01T12:00:00.000Z",
                financier_paid_amount_cents: 150000,
              },
            };
      }
      if (op.tabla === "contracts" && op.tipo === "update") return { data: [] };
      return undefined;
    });
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toEqual({ ok: true, repetido: true });
    expect(ops.some((o) => o.tabla === "events")).toBe(false);
  });
});
