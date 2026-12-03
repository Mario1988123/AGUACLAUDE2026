import { describe, expect, it } from "vitest";
import {
  MARCA_REGENERAR_CUOTA,
  contratoFacturableEnMes,
  cuotaMesYaGestionada,
  decidirCobroCuotaAlAnular,
  mesesCuotaPendientes,
  notasPagoCuotaAnulada,
  periodoDeConceptoCuota,
  sumarMesesPeriodo,
  ultimoDiaMes,
} from "./cuotas-logica";

describe("I3 · cobro de la cuota al anular su factura", () => {
  it("pago y wallet pendientes → se cancelan (la remesa ya no lo cobra)", () => {
    expect(
      decidirCobroCuotaAlAnular({
        pago: { status: "pending", sepa_batch_id: null },
        cargosGcVivos: 0,
        wallet: { status: "pending" },
      }),
    ).toEqual({ accion: "cancelar" });
  });
  it("en una remesa → no se toca y se avisa", () => {
    const r = decidirCobroCuotaAlAnular({
      pago: { status: "pending", sepa_batch_id: "b1" },
      cargosGcVivos: 0,
      wallet: { status: "pending" },
    });
    expect(r.accion).toBe("avisar");
    if (r.accion === "avisar") {
      expect(r.motivo).toMatch(/remesa/);
      expect(r.desvincularWallet).toBe(false);
    }
  });
  it("con cargo de GoCardless vivo → se avisa", () => {
    const r = decidirCobroCuotaAlAnular({
      pago: { status: "pending", sepa_batch_id: null },
      cargosGcVivos: 1,
      wallet: { status: "pending" },
    });
    expect(r.accion).toBe("avisar");
    if (r.accion === "avisar") expect(r.motivo).toMatch(/GoCardless/);
  });
  it("con dinero ya cobrado → se avisa y el wallet se desvincula de la factura anulada", () => {
    const r = decidirCobroCuotaAlAnular({
      pago: { status: "collected_pending_validation", sepa_batch_id: null },
      cargosGcVivos: 0,
      wallet: { status: "collected" },
    });
    expect(r).toMatchObject({ accion: "avisar", desvincularWallet: true });
    // Remesa enviada: el pago pasa a cobrado pero el wallet sigue pendiente.
    const r2 = decidirCobroCuotaAlAnular({
      pago: { status: "collected_pending_validation", sepa_batch_id: "b1" },
      cargosGcVivos: 0,
      wallet: { status: "pending" },
    });
    expect(r2).toMatchObject({ accion: "avisar", desvincularWallet: false });
  });
  it("ya cancelado o sin cobro → nada", () => {
    expect(
      decidirCobroCuotaAlAnular({
        pago: { status: "cancelled", sepa_batch_id: null },
        cargosGcVivos: 0,
        wallet: { status: "cancelled" },
      }),
    ).toEqual({ accion: "nada" });
    expect(decidirCobroCuotaAlAnular({ pago: null, cargosGcVivos: 0, wallet: null })).toEqual({ accion: "nada" });
  });
  it("las notas conservan las anteriores y llevan la marca solo si se regenera", () => {
    expect(notasPagoCuotaAnulada(null, "F-2026-00007", false)).toBe("Cancelado al anular la factura F-2026-00007");
    const n = notasPagoCuotaAnulada("previa", "F-2026-00007", true);
    expect(n.startsWith("previa\n")).toBe(true);
    expect(n).toContain(MARCA_REGENERAR_CUOTA);
  });
});

describe("cuotaMesYaGestionada", () => {
  it("un cobro vivo o anulado sin marca bloquea la generación", () => {
    expect(cuotaMesYaGestionada([{ status: "pending", notes: null }])).toBe(true);
    expect(cuotaMesYaGestionada([{ status: "validated", notes: null }])).toBe(true);
    expect(cuotaMesYaGestionada([{ status: "cancelled", notes: "Cancelado al anular la factura F-1" }])).toBe(true);
  });
  it("anulado CON marca de regenerar → el cron puede volver a crearla", () => {
    expect(
      cuotaMesYaGestionada([{ status: "cancelled", notes: `Cancelado al anular la factura F-1 ${MARCA_REGENERAR_CUOTA}` }]),
    ).toBe(false);
    expect(cuotaMesYaGestionada([])).toBe(false);
  });
  it("si ya se regeneró, el nuevo cobro vivo vuelve a bloquear (no hay bucle)", () => {
    expect(
      cuotaMesYaGestionada([
        { status: "cancelled", notes: MARCA_REGENERAR_CUOTA },
        { status: "pending", notes: null },
      ]),
    ).toBe(true);
  });
});

describe("periodoDeConceptoCuota", () => {
  it("lee el mes de los conceptos del cron", () => {
    expect(periodoDeConceptoCuota("Cuota mensual · 2026-10")).toBe("2026-10");
    expect(periodoDeConceptoCuota("Cuota mensual 2026-11")).toBe("2026-11");
    expect(periodoDeConceptoCuota("1ª cuota · Senda")).toBeNull();
    expect(periodoDeConceptoCuota("Fianza · 2026-10")).toBeNull();
  });
});

describe("I4 · recuperación de cuotas", () => {
  const sinFechas = { billing_starts_at: null, service_start_date: null, pausas: [] };
  const desdeMayo = { billing_starts_at: null, service_start_date: "2026-05-19", pausas: [] };

  it("aritmética de meses", () => {
    expect(sumarMesesPeriodo("2026-01", -1)).toBe("2025-12");
    expect(sumarMesesPeriodo("2026-12", 1)).toBe("2027-01");
    expect(ultimoDiaMes("2026-02")).toBe("2026-02-28");
    expect(ultimoDiaMes("2028-02")).toBe("2028-02-29");
  });

  it("si el día 1 falló, al día siguiente se genera el mes en curso", () => {
    expect(
      mesesCuotaPendientes({
        mesActual: "2026-12",
        contrato: desdeMayo,
        mesesGestionados: new Set(["2026-10", "2026-11"]),
      }),
    ).toEqual(["2026-12"]);
  });

  it("recupera hasta 2 meses atrás, del más antiguo al más reciente", () => {
    expect(
      mesesCuotaPendientes({ mesActual: "2026-12", contrato: desdeMayo, mesesGestionados: new Set() }),
    ).toEqual(["2026-10", "2026-11", "2026-12"]);
  });

  it("idempotente: con todo gestionado no genera nada", () => {
    expect(
      mesesCuotaPendientes({
        mesActual: "2026-12",
        contrato: desdeMayo,
        mesesGestionados: new Set(["2026-10", "2026-11", "2026-12"]),
      }),
    ).toEqual([]);
  });

  it("no cobra un mes que empezó a mitad (servicio desde el 15)", () => {
    const c = { billing_starts_at: null, service_start_date: "2026-11-15", pausas: [] };
    expect(mesesCuotaPendientes({ mesActual: "2026-12", contrato: c, mesesGestionados: new Set() })).toEqual([
      "2026-12",
    ]);
    expect(contratoFacturableEnMes(c, "2026-11", "2026-12")).toBe(false);
  });

  it("respeta «factura desde» de los contratos heredados", () => {
    const c = { billing_starts_at: "2026-12-01", service_start_date: "2025-01-10", pausas: [] };
    expect(mesesCuotaPendientes({ mesActual: "2026-12", contrato: c, mesesGestionados: new Set() })).toEqual([
      "2026-12",
    ]);
  });

  it("no genera un mes en que el contrato estaba pausado el día 1", () => {
    const c = { ...desdeMayo, pausas: [{ desde: "2026-10-20", hasta: "2026-11-10" }] };
    expect(mesesCuotaPendientes({ mesActual: "2026-12", contrato: c, mesesGestionados: new Set() })).toEqual([
      "2026-10",
      "2026-12",
    ]);
  });

  it("sin fechas de inicio solo genera el mes en curso", () => {
    expect(mesesCuotaPendientes({ mesActual: "2026-12", contrato: sinFechas, mesesGestionados: new Set() })).toEqual([
      "2026-12",
    ]);
  });

  it("cambio de año", () => {
    expect(
      mesesCuotaPendientes({ mesActual: "2027-01", contrato: desdeMayo, mesesGestionados: new Set(["2026-11"]) }),
    ).toEqual(["2026-12", "2027-01"]);
  });
});
