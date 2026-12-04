import { describe, expect, it } from "vitest";
import {
  conceptoCobroManual,
  decidirApunteAlCobrar,
  errorVinculoCuota,
  esConceptoCobroManual,
  estadoCuota,
  filaHistorial,
  filasCobroManual,
  instanteCobro,
  ordenarHistorial,
  totalesHistorial,
  transicionCobro,
  validarCobroManual,
} from "./cuotas-estado";

const HOY = "2026-12-04";
const AHORA = "2026-12-04T18:00:00.000Z";
const BASE = { importeCents: 3290, fecha: HOY, metodo: "cash", motivo: "regularizacion", nota: "" };

describe("apunte de cartera al cobrar a mano", () => {
  it("decide reutilizar, crear o nada", () => {
    expect(decidirApunteAlCobrar("cash", null)).toBe("crear");
    expect(decidirApunteAlCobrar("bizum", { status: "cancelled" })).toBe("crear");
    expect(decidirApunteAlCobrar("transfer", { status: "pending" })).toBe("reutilizar");
    expect(decidirApunteAlCobrar("cash", { status: "rejected" })).toBe("reutilizar");
    expect(decidirApunteAlCobrar("cash", { status: "collected" })).toBe("ninguno");
    expect(decidirApunteAlCobrar("direct_debit", null)).toBe("ninguno");
  });

  it("lo registra la administración: la cuota nace VALIDADA con la fecha real (Mario 2026-12-04)", () => {
    const p = { status: "rejected", impagada_at: AHORA };
    const t = transicionCobro(p, { ahora: AHORA, usuarioId: "lara", metodo: "cash", fechaCobro: "2026-12-01T12:00:00.000Z" });
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    expect(t.update).toMatchObject({
      status: "validated",
      collected_at: "2026-12-01T12:00:00.000Z",
      validated_at: "2026-12-01T12:00:00.000Z",
      validated_by_user_id: "lara",
      cobrada_manual_metodo: "cash",
    });
    expect(estadoCuota({ ...p, ...(t.update as { status: string }) })).toBe("regularizada");
  });
});

describe("cobro manual: validación", () => {
  it("acepta un cobro correcto y limpia la nota", () => {
    expect(validarCobroManual({ ...BASE, nota: "  pagó   en oficina " }, HOY)).toEqual({
      ok: true,
      importeCents: 3290,
      fecha: HOY,
      metodo: "cash",
      motivo: "regularizacion",
      nota: "pagó en oficina",
    });
  });

  it("rechaza importes, fechas, métodos y conceptos malos", () => {
    expect(validarCobroManual({ ...BASE, importeCents: 0 }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, importeCents: 12.5 }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, importeCents: 10_000_001 }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, fecha: "2026-12-05" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, fecha: "2026-02-30" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, fecha: "2024-01-01" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, fecha: "" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, metodo: "direct_debit" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, motivo: "x" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, motivo: "otro" }, HOY).ok).toBe(false);
    expect(validarCobroManual({ ...BASE, motivo: "otro", nota: "venta de garrafa" }, HOY).ok).toBe(true);
  });

  it("fecha guardada: hoy = ahora; otro día = mediodía UTC de ese día", () => {
    expect(instanteCobro(HOY, HOY, AHORA)).toBe(AHORA);
    expect(instanteCobro("2026-11-30", HOY, AHORA)).toBe("2026-11-30T12:00:00.000Z");
  });

  it("vinculado a una cuota: solo impagada o pendiente y por su importe", () => {
    expect(errorVinculoCuota({ amount_cents: 3290, estado: "impagada" }, 3290)).toBeNull();
    expect(errorVinculoCuota({ amount_cents: 3290, estado: "pendiente" }, 3290)).toBeNull();
    expect(errorVinculoCuota({ amount_cents: 3290, estado: "impagada" }, 1000)).toMatch(/importe/);
    expect(errorVinculoCuota({ amount_cents: 3290, estado: "tadossi" }, 3290)).toMatch(/no se le puede/);
  });
});

describe("cobro manual: filas y historial", () => {
  it("pago con la clave como id; pago y apunte nacen validados con la fecha real", () => {
    const { pago, apunte } = filasCobroManual({
      clave: "11111111-1111-4111-8111-111111111111",
      companyId: "e1",
      contractId: "k1",
      customerId: "cli",
      usuarioId: "lara",
      cuando: AHORA,
      importeCents: 5000,
      metodo: "bizum",
      motivo: "cuota_atrasada",
      nota: "octubre",
    });
    expect(pago).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      company_id: "e1",
      concept: "Cobro manual · Cuota atrasada · octubre",
      status: "validated",
      moment: "intermediate",
      method: "bizum",
      collected_at: AHORA,
      validated_at: AHORA,
      validated_by_user_id: "lara",
    });
    expect(apunte).toMatchObject({
      company_id: "e1",
      contract_payment_id: "11111111-1111-4111-8111-111111111111",
      customer_id: "cli",
      status: "validated",
      method: "bizum",
      collected_by_user_id: "lara",
      collected_at: AHORA,
      validated_at: AHORA,
      validated_by_user_id: "lara",
      settled_at: null,
    });
    const efectivo = filasCobroManual({ clave: "c", companyId: "e1", contractId: "k1", customerId: null, usuarioId: "u", cuando: AHORA, importeCents: 1, metodo: "cash", motivo: "otro", nota: "x" });
    expect(efectivo.apunte).toMatchObject({ status: "settled", settled_at: AHORA, validated_at: AHORA });
  });

  it("en el historial: sin mes aunque la nota lleve fecha, con quién lo cobró, y suma como cobrado", () => {
    const concepto = conceptoCobroManual("regularizacion", "pago de 2026-10");
    expect(esConceptoCobroManual(concepto)).toBe(true);
    expect(esConceptoCobroManual("Cuota mensual · 2026-10")).toBe(false);
    const fila = filaHistorial(
      {
        id: "m",
        concept: concepto,
        amount_cents: 5000,
        status: "collected_pending_validation",
        created_at: AHORA,
        collected_at: "2026-11-20T12:00:00.000Z",
        collected_by_user_id: "lara",
        cobrada_manual_metodo: "cash",
      },
      new Map([["lara", "Lara"]]),
    );
    expect(fila).toMatchObject({ periodo: null, estado: "cobrada", quien: "Lara", metodo: "cash", fecha: "2026-11-20T12:00:00.000Z" });
    expect(totalesHistorial([fila]).cobrado_cents).toBe(5000);
    const orden = ordenarHistorial([
      { periodo: "2026-10", fecha: "2026-10-01T00:00:00Z", id: "oct" },
      fila,
      { periodo: "2026-12", fecha: "2026-12-01T00:00:00Z", id: "dic" },
    ]);
    expect(orden.map((f) => f.id)).toEqual(["dic", "m", "oct"]);
  });
});
