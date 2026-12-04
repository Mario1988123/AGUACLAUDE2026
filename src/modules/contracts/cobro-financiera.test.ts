import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { bdFalsa, filtro, type Op, type Respuesta } from "@/modules/gocardless/bd-falsa.test-util";
import { totalesHistorial } from "@/modules/invoices/cuotas-estado";
import {
  ERROR_FINANCIERA_COBRADA,
  ERROR_FINANCIERA_FIJA,
  avisoDiferencia,
  camposCobroFinanciera,
  decidirCobroFinanciera,
  desgloseFinanciera,
  errorCambioFinanciera,
  errorDiferencia,
  filaCobroFinanciera,
  netoEsperado,
  validarCobroFinanciera,
  type ConfigFinanciera,
  type ContratoCobroFinanciera,
  type ContratoDesglose,
} from "./cobro-financiera";
import { liberarReservaFinancieraNucleo, registrarCobroFinancieraNucleo } from "./cobro-financiera-servidor";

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
      motivoDiferencia: null,
    });
    expect(validarCobroFinanciera({ importeCents: 1, fecha: HOY, reservaPendiente: true }, HOY)).toMatchObject({ reservaPendiente: true });
    expect(validarCobroFinanciera({ importeCents: 1, fecha: HOY, motivoDiferencia: "  comisión  " }, HOY)).toMatchObject({
      motivoDiferencia: "comisión",
    });
    expect(validarCobroFinanciera({ importeCents: 1, fecha: HOY, motivoDiferencia: "x".repeat(301) }, HOY).ok).toBe(false);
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
      financier_expected_amount_cents: null,
      financier_paid_diff_reason: null,
    });
    // Guarda esperado y real; el motivo solo si no cuadran.
    expect(camposCobroFinanciera({ importeCents: 5, reservaPendiente: false, esperadoCents: 7, motivoDiferencia: "comisión" }, "X")).toMatchObject({
      financier_expected_amount_cents: 7,
      financier_paid_diff_reason: "comisión",
    });
    expect(camposCobroFinanciera({ importeCents: 7, reservaPendiente: false, esperadoCents: 7, motivoDiferencia: "sobra" }, "X")).toMatchObject({
      financier_paid_diff_reason: null,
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

// ---------------------------------------------------------------------------
// Neto esperado con la configuración de la financiera (Mario 2026-12-04)
// ---------------------------------------------------------------------------

/** UFA en producción: financiación, reserva 4 %, coeficiente 0,02395 a 48 meses. */
const UFA: ConfigFinanciera = {
  nombre: "UFA",
  kind: "financing",
  reserve_pct: 4,
  residual_pct: null,
  coeficientes: [
    { term_months: 12, coefficient: 0.02395 },
    { term_months: 48, coefficient: 0.02395 },
  ],
};
const GRENKE: ConfigFinanciera = {
  nombre: "GRENKE",
  kind: "renting_strict",
  reserve_pct: null,
  residual_pct: 3,
  coeficientes: [{ term_months: 48, coefficient: 0.02375 }],
};
const SIN_DATOS: ContratoDesglose = {
  monthly_cents: null,
  duration_months: null,
  financier_payment_cents: null,
  financier_term_months: null,
  financier_coefficient: null,
  financier_reserve_cents: null,
  financier_residual_cents: null,
};

describe("desgloseFinanciera: neto esperado", () => {
  it("contrato real C-2026-0006 (110 € × 48): capital acordado, reserva del contrato, intereses = cuotas − capital", () => {
    const d = desgloseFinanciera(
      {
        ...SIN_DATOS,
        monthly_cents: 11000,
        duration_months: 48,
        financier_payment_cents: 459290,
        financier_term_months: 48,
        financier_coefficient: "0.023950",
        financier_reserve_cents: 18372,
      },
      UFA,
    );
    expect(d).toMatchObject({
      capitalCents: 459290,
      origenCapital: "acordado",
      plazoMeses: 48,
      coeficiente: 0.02395,
      totalCuotasCents: 528000,
      interesesCents: 528000 - 459290,
      reservaCents: 18372,
      netoConReservaCents: 459290 - 18372,
      netoSinReservaCents: 459290,
      falta: null,
    });
    expect(netoEsperado(d, true)).toBe(440918);
    expect(netoEsperado(d, false)).toBe(459290);
  });

  it("sin capital acordado: cuota ÷ coeficiente del plazo de la financiera, y reserva por su %", () => {
    const d = desgloseFinanciera({ ...SIN_DATOS, monthly_cents: 2395, duration_months: 48 }, UFA);
    expect(d.capitalCents).toBe(100000);
    expect(d.origenCapital).toBe("coeficiente");
    expect(d.reservaCents).toBe(4000);
    expect(netoEsperado(d, true)).toBe(96000);
  });

  it("renting puro: el residual se informa pero no se descuenta", () => {
    const d = desgloseFinanciera({ ...SIN_DATOS, monthly_cents: 2375, financier_term_months: 48 }, GRENKE);
    expect(d.capitalCents).toBe(100000);
    expect(d.residualCents).toBe(3000);
    expect(d.reservaCents).toBe(0);
    expect(netoEsperado(d, true)).toBe(100000);
  });

  it("sin datos para calcular: lo dice y no hay esperado (se pone a mano)", () => {
    const sinCoef = desgloseFinanciera({ ...SIN_DATOS, monthly_cents: 5000, duration_months: 36 }, UFA);
    expect(sinCoef.capitalCents).toBeNull();
    expect(sinCoef.falta).toMatch(/UFA no tiene coeficiente para 36 meses/);
    expect(netoEsperado(sinCoef, true)).toBeNull();
    expect(desgloseFinanciera({ ...SIN_DATOS, duration_months: 48 }, UFA).falta).toMatch(/cuota mensual/);
    expect(desgloseFinanciera({ ...SIN_DATOS, monthly_cents: 5000, duration_months: 48 }, null).falta).toMatch(/financiera asignada/);
  });

  it("diferencia: motivo obligatorio solo si hay esperado y no cuadra; aviso con la cifra", () => {
    expect(errorDiferencia(100, 100, null)).toBeNull();
    expect(errorDiferencia(90, null, null)).toBeNull();
    expect(errorDiferencia(90, 100, null)).toMatch(/motivo/);
    expect(errorDiferencia(90, 100, "ok")).toMatch(/motivo/);
    expect(errorDiferencia(90, 100, "comisión de apertura")).toBeNull();
    expect(avisoDiferencia(100, 100)).toBeNull();
    expect(avisoDiferencia(9000, 10000)).toMatch(/faltan 10,00/);
    expect(avisoDiferencia(11000, 10000)).toMatch(/sobran 10,00/);
  });
});

describe("financiera fija en un renting firmado (Mario 2026-12-04)", () => {
  const firmado = { signed_at: "2026-11-20T10:00:00Z", financier_id: "f1", payment_state: "pending" };
  it("antes de firmar se puede todo", () => {
    expect(errorCambioFinanciera({ ...firmado, signed_at: null }, null)).toBeNull();
    expect(errorCambioFinanciera({ ...firmado, signed_at: null }, "f2")).toBeNull();
  });
  it("firmado: no se quita ni se cambia; sí se corrige la misma mientras su cobro esté pendiente", () => {
    expect(errorCambioFinanciera(firmado, null)).toBe(ERROR_FINANCIERA_FIJA);
    expect(errorCambioFinanciera(firmado, "f2")).toBe(ERROR_FINANCIERA_FIJA);
    expect(errorCambioFinanciera(firmado, "f1")).toBeNull();
    expect(errorCambioFinanciera({ ...firmado, payment_state: "paid_financier" }, "f1")).toBe(ERROR_FINANCIERA_COBRADA);
  });
  it("firmado sin financiera: se puede asignar", () => {
    expect(errorCambioFinanciera({ ...firmado, financier_id: null }, "f1")).toBeNull();
  });
});

describe("registrarCobroFinancieraNucleo", () => {
  const BASE = {
    companyId: "e1",
    contractId: "k1",
    usuarioId: "lara",
    importeCents: 440918,
    fecha: "2026-12-01",
    cuando: "2026-12-01T12:00:00.000Z",
    reservaPendiente: true,
  };
  const CONTRATO = {
    id: "k1",
    customer_id: "cli1",
    reference_code: "C-2026-0006",
    ...RENTING,
    financier_wallet_entry_id: null,
    monthly_cents: 11000,
    duration_months: 48,
    financier_payment_cents: 459290,
    financier_term_months: 48,
    financier_coefficient: "0.023950",
    financier_reserve_cents: 18372,
    financier_residual_cents: null,
  };
  const responder = (extra?: (op: Op) => Respuesta | undefined) => (op: Op): Respuesta => {
    const r = extra?.(op);
    if (r) return r;
    if (op.tabla === "contracts" && op.tipo === "select") return { data: CONTRATO };
    if (op.tabla === "contracts" && op.tipo === "update") return { data: [{ id: "k1" }] };
    if (op.tabla === "financiers") return { data: [{ id: "f1", name: "UFA", kind: "financing", reserve_pct: "4.000", residual_pct: null }] };
    if (op.tabla === "financier_coefficients") return { data: [{ financier_id: "f1", term_months: 48, coefficient: "0.02395" }] };
    if (op.tabla === "wallet_entries" && op.tipo === "insert") return { data: { id: "w1" } };
    return { data: null };
  };

  it("registra el neto esperado: contrato reservado desde «pendiente», UN apunte validado por el real y UN evento", async () => {
    const { db, ops } = bdFalsa(responder());
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toEqual({ ok: true, repetido: false, esperadoCents: 440918, aviso: null, walletEntryId: "w1" });
    const upd = ops.find((o) => o.tabla === "contracts" && o.tipo === "update")!;
    expect(upd.datos).toEqual({
      payment_state: "reserve_pending",
      financier_paid_at: "2026-12-01T12:00:00.000Z",
      financier_paid_amount_cents: 440918,
      financier_expected_amount_cents: 440918,
      financier_paid_diff_reason: null,
    });
    expect(filtro(upd, "eq", "company_id")).toBe("e1");
    expect(filtro(upd, "eq", "payment_state")).toBe("pending");
    const apuntes = ops.filter((o) => o.tabla === "wallet_entries" && o.tipo === "insert");
    expect(apuntes).toHaveLength(1);
    expect(apuntes[0]!.datos).toMatchObject({
      company_id: "e1",
      contract_id: "k1",
      customer_id: "cli1",
      amount_cents: 440918,
      method: "financing",
      status: "validated",
      collected_at: "2026-12-01T12:00:00.000Z",
      validated_at: "2026-12-01T12:00:00.000Z",
      concept: "Cobro de la financiera (UFA) · C-2026-0006",
    });
    const enlace = ops.filter((o) => o.tabla === "contracts" && o.tipo === "update")[1]!;
    expect(enlace.datos).toEqual({ financier_wallet_entry_id: "w1" });
    expect(filtro(ops.find((o) => o.tabla === "financiers")!, "eq", "company_id")).toBe("e1");
    const eventos = ops.filter((o) => o.tabla === "events" && o.tipo === "insert");
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.datos).toMatchObject({
      company_id: "e1",
      kind: "contract.financier_paid",
      payload: { expected_amount_cents: 440918, paid_amount_cents: 440918, diferencia_cents: 0, wallet_entry_id: "w1" },
    });
  });

  it("importe distinto sin motivo → error y NADA escrito", async () => {
    const { db, ops } = bdFalsa(responder());
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE, importeCents: 430000 });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/motivo/) });
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
  });

  it("importe distinto con motivo → se registra el real, guarda esperado y motivo, y avisa", async () => {
    const { db, ops } = bdFalsa(responder());
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE, importeCents: 430000, motivoDiferencia: "Comisión de apertura" });
    expect(r).toMatchObject({ ok: true, repetido: false, esperadoCents: 440918, aviso: expect.stringMatching(/faltan 109,18/) });
    const upd = ops.find((o) => o.tabla === "contracts" && o.tipo === "update")!;
    expect(upd.datos).toMatchObject({
      financier_paid_amount_cents: 430000,
      financier_expected_amount_cents: 440918,
      financier_paid_diff_reason: "Comisión de apertura",
    });
    expect(ops.find((o) => o.tabla === "wallet_entries")!.datos).toMatchObject({ amount_cents: 430000 });
  });

  it("financiera sin datos para calcular: se acepta el real a mano sin motivo", async () => {
    const { db, ops } = bdFalsa(
      responder((op) =>
        op.tabla === "contracts" && op.tipo === "select"
          ? { data: { ...CONTRATO, financier_payment_cents: null, financier_coefficient: null, duration_months: 36, financier_term_months: 36 } }
          : undefined,
      ),
    );
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE, importeCents: 123456 });
    expect(r).toMatchObject({ ok: true, esperadoCents: null });
    expect(ops.find((o) => o.tabla === "contracts" && o.tipo === "update")!.datos).toMatchObject({
      financier_expected_amount_cents: null,
      financier_paid_amount_cents: 123456,
    });
  });

  it("segundo clic con el mismo cobro: repetido, sin update, sin apunte ni evento", async () => {
    const { db, ops } = bdFalsa(
      responder((op) =>
        op.tabla === "contracts" && op.tipo === "select"
          ? {
              data: {
                ...CONTRATO,
                payment_state: "reserve_pending",
                financier_paid_at: "2026-12-01T12:00:00.000Z",
                financier_paid_amount_cents: 440918,
                financier_wallet_entry_id: "w1",
              },
            }
          : undefined,
      ),
    );
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toMatchObject({ ok: true, repetido: true, walletEntryId: "w1" });
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
  });

  it("carrera (dos caminos a la vez): el update no toca nada y ya está registrado igual → repetido, sin apunte", async () => {
    let lecturas = 0;
    const { db, ops } = bdFalsa(
      responder((op) => {
        if (op.tabla === "contracts" && op.tipo === "select") {
          lecturas += 1;
          return lecturas === 1
            ? { data: CONTRATO }
            : {
                data: {
                  ...CONTRATO,
                  payment_state: "reserve_pending",
                  financier_paid_at: "2026-12-01T12:00:00.000Z",
                  financier_paid_amount_cents: 440918,
                },
              };
        }
        if (op.tabla === "contracts" && op.tipo === "update") return { data: [] };
        return undefined;
      }),
    );
    const r = await registrarCobroFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toMatchObject({ ok: true, repetido: true });
    expect(ops.some((o) => o.tabla === "wallet_entries" || o.tabla === "events")).toBe(false);
  });

  it("si no se puede crear el apunte, el contrato vuelve a «pendiente» y no hay evento", async () => {
    const { db, ops } = bdFalsa(
      responder((op) => (op.tabla === "wallet_entries" && op.tipo === "insert" ? { error: { message: "boom" } } : undefined)),
    );
    await expect(registrarCobroFinancieraNucleo({ admin: db, ...BASE })).rejects.toThrow(/No se pudo registrar el cobro en la cartera/);
    const updates = ops.filter((o) => o.tabla === "contracts" && o.tipo === "update");
    expect(updates[1]!.datos).toMatchObject({ payment_state: "pending", financier_paid_amount_cents: null });
    expect(filtro(updates[1]!, "eq", "payment_state")).toBe("reserve_pending");
    expect(ops.some((o) => o.tabla === "events")).toBe(false);
  });
});

describe("liberarReservaFinancieraNucleo", () => {
  const BASE = { companyId: "e1", contractId: "k1", usuarioId: "lara", importeCents: 18372, cuando: "2027-01-10T12:00:00.000Z" };
  const fila = { id: "k1", customer_id: "cli1", reference_code: "C-2026-0006", financier_id: "f1", payment_state: "reserve_pending", financier_paid_amount_cents: 440918 };

  it("suma la reserva con compare-and-set y crea su apunte validado", async () => {
    const { db, ops } = bdFalsa((op) => {
      if (op.tabla === "contracts" && op.tipo === "select") return { data: fila };
      if (op.tabla === "contracts" && op.tipo === "update") return { data: [{ id: "k1" }] };
      if (op.tabla === "financiers") return { data: [{ id: "f1", name: "UFA" }] };
      if (op.tabla === "wallet_entries" && op.tipo === "insert") return { data: { id: "w2" } };
      return { data: [] };
    });
    const r = await liberarReservaFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toEqual({ ok: true, walletEntryId: "w2" });
    const upd = ops.find((o) => o.tabla === "contracts" && o.tipo === "update")!;
    expect(upd.datos).toEqual({ payment_state: "paid_financier", financier_paid_amount_cents: 459290 });
    expect(filtro(upd, "eq", "financier_paid_amount_cents")).toBe(440918);
    expect(ops.find((o) => o.tabla === "wallet_entries")!.datos).toMatchObject({
      amount_cents: 18372,
      method: "financing",
      status: "validated",
      concept: "Reserva liberada por la financiera (UFA) · C-2026-0006",
    });
  });

  it("ya liberada (segundo clic): error y nada escrito", async () => {
    const { db, ops } = bdFalsa((op) =>
      op.tabla === "contracts" && op.tipo === "select" ? { data: { ...fila, payment_state: "paid_financier" } } : { data: null },
    );
    const r = await liberarReservaFinancieraNucleo({ admin: db, ...BASE });
    expect(r).toMatchObject({ ok: false });
    expect(ops.some((o) => o.tipo !== "select")).toBe(false);
  });
});
