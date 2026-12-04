import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/config/fiscal/load", () => ({ loadFiscalSettings: vi.fn() }));

import {
  cuotaPendienteTrasPrimeraCuota,
  estadoCambioPrimeraCuota,
  importeBrutoMes,
  mesSiguienteDe,
  prorrateoMesInicio,
  textosCuotaMes,
} from "./primera-cuota";
import {
  contratoFacturableEnMes,
  cuotaMesYaGestionada,
  mesesCuotaPendientes,
  periodoDeConceptoCuota,
} from "./cuotas-logica";
import { registrarCuotaMensualContrato } from "./create-core";

/**
 * Prorrateo del mes de inicio (Mario 2026-12-04): inicio después del 15 con
 * «1ª cuota este mes» → cuota × (días del inicio a fin de mes) / días del mes,
 * redondeado a céntimos (mitad lejos del cero, como importes.ts).
 */

const CUOTA = 3000;
const pend = (mes: string, inicio: string, primera: number, mesSiguiente = false, cuota = CUOTA) =>
  cuotaPendienteTrasPrimeraCuota({
    monthLabel: mes,
    serviceStartDate: inicio,
    monthlyCents: cuota,
    primeraCuotaCents: primera,
    primeraCuotaMesSiguiente: mesSiguiente,
  });

describe("prorrateoMesInicio: importes", () => {
  it.each([
    // [inicio, días cobrados, días del mes, importe]
    ["2026-12-16", 16, 31, 1548], // 3000 × 16/31 = 1548,39
    ["2026-12-20", 12, 31, 1161], // 1161,29
    ["2026-12-31", 1, 31, 97], // 96,77
    ["2027-04-16", 15, 30, 1500], // mes de 30 días
    ["2027-04-20", 11, 30, 1100],
    ["2027-04-30", 1, 30, 100],
    ["2027-02-16", 13, 28, 1393], // febrero de 28: 1392,86
    ["2027-02-20", 9, 28, 964], // 964,29
    ["2027-02-28", 1, 28, 107], // 107,14
    ["2028-02-16", 14, 29, 1448], // febrero bisiesto: 1448,28
    ["2028-02-20", 10, 29, 1034], // 1034,48
    ["2028-02-29", 1, 29, 103], // 103,45
  ])("inicio %s → %i de %i días = %i céntimos", (inicio, dias, diasMes, importe) => {
    const p = prorrateoMesInicio(inicio, false, CUOTA)!;
    expect(p).toMatchObject({ dias, diasMes, importeCents: importe, diaHasta: diasMes });
  });

  it("redondeo mitad lejos del cero: 3290 × 12/31 = 1273,5 → 1274", () => {
    expect(prorrateoMesInicio("2026-12-20", false, 3290)!.importeCents).toBe(1274);
  });

  it("no hay prorrateo del 1 al 15, con «mes siguiente», sin fecha o antes de diciembre de 2026", () => {
    expect(prorrateoMesInicio("2026-12-15", false, CUOTA)).toBeNull();
    expect(prorrateoMesInicio("2026-12-01", false, CUOTA)).toBeNull();
    expect(prorrateoMesInicio("2026-12-20", true, CUOTA)).toBeNull();
    expect(prorrateoMesInicio(null, false, CUOTA)).toBeNull();
    expect(prorrateoMesInicio("2026-11-20", false, CUOTA)).toBeNull();
  });

  it("importe bruto de cada mes", () => {
    const b = (mes: string, inicio: string, ms = false) =>
      importeBrutoMes({ monthLabel: mes, serviceStartDate: inicio, monthlyCents: CUOTA, primeraCuotaMesSiguiente: ms });
    expect(b("2026-12", "2026-12-20")).toBe(1161);
    expect(b("2027-01", "2026-12-20")).toBe(CUOTA);
    expect(b("2026-12", "2026-12-20", true)).toBe(0);
    expect(b("2026-12", "2026-12-10")).toBe(CUOTA); // del 1 al 15: como siempre
  });
});

describe("1ª cuota cobrada al firmar frente al prorrateo", () => {
  it("sin 1ª cuota: el mes de inicio se cobra en parte proporcional y el resto, completos", () => {
    expect(pend("2026-12", "2026-12-20", 0)).toBe(1161);
    expect(pend("2027-01", "2026-12-20", 0)).toBe(CUOTA);
  });

  it("1ª cuota MENOR que el prorrateo: se cobra la diferencia del mes de inicio", () => {
    expect(pend("2026-12", "2026-12-20", 1000)).toBe(161);
    expect(pend("2027-01", "2026-12-20", 1000)).toBe(CUOTA);
  });

  it("1ª cuota igual al prorrateo: mes de inicio cubierto, el siguiente entero", () => {
    expect(pend("2026-12", "2026-12-20", 1161)).toBe(0);
    expect(pend("2027-01", "2026-12-20", 1161)).toBe(CUOTA);
  });

  it("1ª cuota MAYOR que el prorrateo: lo que sobra se descuenta del mes siguiente", () => {
    expect(pend("2026-12", "2026-12-20", CUOTA)).toBe(0);
    expect(pend("2027-01", "2026-12-20", CUOTA)).toBe(1161); // 3000 − (3000 − 1161)
    expect(pend("2027-02", "2026-12-20", CUOTA)).toBe(CUOTA);
  });

  it("1ª cuota que supera prorrateo + mes siguiente: el saldo sigue bajando meses, no se pierde", () => {
    // 5000 = 1161 (dic) + 3000 (ene) + 839 (feb)
    expect(pend("2026-12", "2026-12-20", 5000)).toBe(0);
    expect(pend("2027-01", "2026-12-20", 5000)).toBe(0);
    expect(pend("2027-02", "2026-12-20", 5000)).toBe(CUOTA - 839);
    expect(pend("2027-03", "2026-12-20", 5000)).toBe(CUOTA);
  });

  it("inicio el 31: 1 día", () => {
    expect(pend("2026-12", "2026-12-31", 0)).toBe(97);
    expect(pend("2026-12", "2026-12-31", CUOTA)).toBe(0);
    expect(pend("2027-01", "2026-12-31", CUOTA)).toBe(97);
  });

  it("año completo: lo cobrado (1ª cuota + cuotas) = prorrateo + 11 cuotas, en todos los casos", () => {
    for (const inicio of ["2026-12-16", "2026-12-20", "2026-12-31", "2027-02-20", "2028-02-29", "2027-04-16"]) {
      const prorr = prorrateoMesInicio(inicio, false, CUOTA)!.importeCents;
      for (const primera of [0, 500, prorr, CUOTA, 5000]) {
        let mes = inicio.slice(0, 7);
        let total = primera;
        for (let i = 0; i < 12; i++) {
          total += pend(mes, inicio, primera);
          mes = mesSiguienteDe(mes);
        }
        expect(total, `${inicio} con 1ª cuota ${primera}`).toBe(prorr + 11 * CUOTA);
      }
    }
  });

  it("«mes siguiente» no cambia: mes de inicio a 0 y 12 cuotas completas desde el siguiente", () => {
    for (const primera of [0, 2000, CUOTA]) {
      expect(pend("2026-12", "2026-12-20", primera, true)).toBe(0);
      let mes = "2027-01";
      let total = primera;
      for (let i = 0; i < 12; i++) {
        total += pend(mes, "2026-12-20", primera, true);
        mes = mesSiguienteDe(mes);
      }
      expect(total).toBe(12 * CUOTA);
    }
  });

  it("inicio del 1 al 15 no cambia: mes de inicio completo menos la 1ª cuota", () => {
    expect(pend("2026-12", "2026-12-10", CUOTA)).toBe(0);
    expect(pend("2026-12", "2026-12-10", 0)).toBe(CUOTA);
    expect(pend("2027-01", "2026-12-10", CUOTA)).toBe(CUOTA);
  });

  it("contratos que empezaron antes de diciembre de 2026: regla anterior", () => {
    expect(pend("2026-11", "2026-11-20", CUOTA)).toBe(0);
    expect(pend("2026-12", "2026-11-20", CUOTA)).toBe(CUOTA);
  });
});

describe("cron: el mes de inicio prorrateado se genera una vez", () => {
  const c = (inicio: string, ms = false) => ({
    billing_starts_at: null,
    service_start_date: inicio,
    pausas: [],
    primera_cuota_mes_siguiente: ms,
  });

  it("toca el mes de inicio a partir del día de inicio, no antes", () => {
    expect(contratoFacturableEnMes(c("2026-12-20"), "2026-12", "2026-12", "2026-12-19")).toBe(false);
    expect(contratoFacturableEnMes(c("2026-12-20"), "2026-12", "2026-12", "2026-12-20")).toBe(true);
    expect(contratoFacturableEnMes(c("2026-12-20"), "2027-01", "2027-01", "2027-01-01")).toBe(true);
  });

  it("«mes siguiente» y del 1 al 15: el mes de inicio sigue sin generarse (como siempre)", () => {
    expect(contratoFacturableEnMes(c("2026-12-20", true), "2026-12", "2026-12", "2026-12-28")).toBe(false);
    expect(contratoFacturableEnMes(c("2026-12-10"), "2026-12", "2026-12", "2026-12-28")).toBe(false);
    expect(contratoFacturableEnMes(c("2026-12-01"), "2026-12", "2026-12", "2026-12-28")).toBe(true);
  });

  it("si el cron corre después (o el inicio es de un mes pasado), lo recupera al ponerse al día", () => {
    expect(
      mesesCuotaPendientes({
        mesActual: "2027-02",
        hoy: "2027-02-03",
        contrato: c("2026-12-20"),
        mesesGestionados: new Set(),
      }),
    ).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("idempotente: con el mes de inicio ya gestionado no se repite", () => {
    const concepto = `Cuota mensual · 2026-12 (diciembre, proporcional del 20 al 31)`;
    expect(periodoDeConceptoCuota(concepto)).toBe("2026-12");
    const gestionados = new Set<string>();
    if (cuotaMesYaGestionada([{ status: "pending", notes: null }])) gestionados.add(periodoDeConceptoCuota(concepto)!);
    const args = { mesActual: "2026-12", hoy: "2026-12-21", contrato: c("2026-12-20"), mesesGestionados: gestionados };
    expect(mesesCuotaPendientes(args)).toEqual([]);
    expect(mesesCuotaPendientes({ ...args, mesesGestionados: new Set() })).toEqual(["2026-12"]);
  });

  it("factura desde posterior al inicio o pausa ese día: no se cobra el prorrateo", () => {
    expect(
      contratoFacturableEnMes({ ...c("2026-12-20"), billing_starts_at: "2027-01-01" }, "2026-12", "2026-12", "2026-12-28"),
    ).toBe(false);
    expect(
      contratoFacturableEnMes(
        { ...c("2026-12-20"), pausas: [{ desde: "2026-12-19", hasta: "2026-12-22" }] },
        "2026-12",
        "2026-12",
        "2026-12-28",
      ),
    ).toBe(false);
  });
});

describe("conceptos de la cuota", () => {
  const p = prorrateoMesInicio("2026-12-20", false, CUOTA);
  it("prorrateo: el concepto lo dice y empieza por «Cuota mensual · AAAA-MM»", () => {
    const t = textosCuotaMes({ monthLabel: "2026-12", prorrateo: p, pendiente: 1161, bruto: 1161 });
    expect(t.sufijo).toBe(" (diciembre, proporcional del 20 al 31)");
    expect(t.linea).toBe("Cuota mensual · 2026-12 (diciembre, proporcional del 20 al 31): 12 de 31 días");
  });
  it("prorrateo con 1ª cuota descontada", () => {
    expect(textosCuotaMes({ monthLabel: "2026-12", prorrateo: p, pendiente: 161, bruto: 1161 }).linea).toBe(
      "Cuota mensual · 2026-12 (diciembre, proporcional del 20 al 31): 12 de 31 días · descontada la 1ª cuota cobrada al firmar",
    );
  });
  it("mes siguiente con resto de la 1ª cuota y mes normal", () => {
    expect(textosCuotaMes({ monthLabel: "2027-01", prorrateo: null, pendiente: 1161, bruto: CUOTA })).toEqual({
      sufijo: "",
      linea: "Cuota mensual · 2027-01 · descontada la 1ª cuota cobrada al firmar",
    });
    expect(textosCuotaMes({ monthLabel: "2027-02", prorrateo: null, pendiente: CUOTA, bruto: CUOTA })).toEqual({
      sufijo: "",
      linea: null,
    });
  });
});

describe("registrarCuotaMensualContrato: dos ejecuciones = una cuota", () => {
  it("con factura no anulada del mes de inicio, la segunda pasada no crea nada", async () => {
    const insertadas: string[] = [];
    const admin = {
      from(tabla: string) {
        const q: Record<string, unknown> = {};
        for (const n of ["select", "eq", "not", "is", "ilike", "in"]) q[n] = () => q;
        q.insert = () => {
          insertadas.push(tabla);
          return q;
        };
        q.then = (ok: (r: unknown) => unknown) =>
          Promise.resolve({ data: [], count: tabla === "invoices" ? 1 : 0, error: null }).then(ok);
        return q;
      },
    };
    const r = await registrarCuotaMensualContrato({
      admin,
      companyId: "co",
      contract: { id: "c1", customer_id: "cli", monthly_cents: CUOTA },
      monthLabel: "2026-12",
    });
    expect(r).toEqual({ estado: "ya_existia" });
    expect(insertadas).toEqual([]);
  });

  it("con el cobro prorrateado ya creado (sin factura), tampoco", async () => {
    const admin = {
      from(tabla: string) {
        const q: Record<string, unknown> = {};
        for (const n of ["select", "eq", "not", "is", "ilike", "in"]) q[n] = () => q;
        q.then = (ok: (r: unknown) => unknown) =>
          Promise.resolve(
            tabla === "contract_payments"
              ? {
                  data: [{ id: "p", status: "pending", notes: null, concept: "Cuota mensual · 2026-12 (diciembre, proporcional del 20 al 31)" }],
                  error: null,
                }
              : { data: [], count: 0, error: null },
          ).then(ok);
        return q;
      },
    };
    const r = await registrarCuotaMensualContrato({
      admin,
      companyId: "co",
      contract: { id: "c1", customer_id: "cli", monthly_cents: CUOTA },
      monthLabel: "2026-12",
    });
    expect(r).toEqual({ estado: "ya_existia" });
  });
});

describe("bloqueo de la ficha (estadoCambioPrimeraCuota) sigue igual", () => {
  const base = {
    fechaInicio: "2026-12-20",
    status: "active",
    planType: "rental",
    monthlyCents: CUOTA,
    esAdmin: true,
  };
  it("sin cuotas generadas se puede cambiar", () => {
    expect(estadoCambioPrimeraCuota({ ...base, mesesConCuota: [] }).puede).toBe(true);
  });
  it("con la cuota prorrateada de diciembre generada, se bloquea", () => {
    expect(estadoCambioPrimeraCuota({ ...base, mesesConCuota: ["2026-12"] })).toMatchObject({
      puede: false,
      bloqueadaPorCuota: true,
    });
  });
  it("inicio del 1 al 15: no se puede elegir", () => {
    expect(estadoCambioPrimeraCuota({ ...base, fechaInicio: "2026-12-10", mesesConCuota: [] }).puede).toBe(false);
  });
});
