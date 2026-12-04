import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/config/fiscal/load", () => ({ loadFiscalSettings: vi.fn() }));

import {
  cuotaPendienteTrasPrimeraCuota,
  estadoCambioPrimeraCuota,
  importeBrutoMes,
  inicioContractual,
  mesSiguienteDe,
  puedeElegirMesPrimeraCuota,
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
import { finPermanencia } from "@/modules/contracts/fin-permanencia";

/**
 * Prorrateo del mes de inicio (regla definitiva de Mario, 2026-12-04): inicio
 * cualquier día salvo el 1 con «1ª cuota este mes» → cuota × (días del inicio a fin de mes) / días del mes,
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
    ["2026-12-02", 30, 31, 2903], // 3000 × 30/31 = 2903,23
    ["2026-12-10", 22, 31, 2129], // 2129,03
    ["2026-12-15", 17, 31, 1645], // 1645,16 (sin umbral del 15)
    ["2026-12-16", 16, 31, 1548], // 3000 × 16/31 = 1548,39
    ["2026-12-20", 12, 31, 1161], // 1161,29
    ["2026-12-31", 1, 31, 97], // 96,77
    ["2027-04-16", 15, 30, 1500], // mes de 30 días
    ["2027-04-20", 11, 30, 1100],
    ["2027-04-30", 1, 30, 100],
    ["2027-02-02", 27, 28, 2893], // febrero de 28: 2892,86
    ["2027-02-16", 13, 28, 1393], // 1392,86
    ["2027-02-20", 9, 28, 964], // 964,29
    ["2027-02-28", 1, 28, 107], // 107,14
    ["2028-02-02", 28, 29, 2897], // febrero bisiesto: 2896,55
    ["2028-02-16", 14, 29, 1448], // 1448,28
    ["2028-02-20", 10, 29, 1034], // 1034,48
    ["2028-02-29", 1, 29, 103], // 103,45
  ])("inicio %s → %i de %i días = %i céntimos", (inicio, dias, diasMes, importe) => {
    const p = prorrateoMesInicio(inicio, false, CUOTA)!;
    expect(p).toMatchObject({ dias, diasMes, importeCents: importe, diaHasta: diasMes });
  });

  it("redondeo mitad lejos del cero: 3290 × 12/31 = 1273,5 → 1274", () => {
    expect(prorrateoMesInicio("2026-12-20", false, 3290)!.importeCents).toBe(1274);
  });

  it("no hay prorrateo el día 1, con «mes siguiente», sin fecha o antes de diciembre de 2026", () => {
    expect(prorrateoMesInicio("2026-12-01", false, CUOTA)).toBeNull();
    expect(prorrateoMesInicio("2026-12-10", true, CUOTA)).toBeNull();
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
    expect(b("2026-12", "2026-12-10")).toBe(2129); // ya sin umbral del 15
    expect(b("2026-12", "2026-12-10", true)).toBe(0);
    expect(b("2026-12", "2026-12-01")).toBe(CUOTA); // día 1: mes entero
    expect(b("2026-12", "2026-12-01", true)).toBe(CUOTA); // día 1: la marca no se aplica
  });

  it("solo se elige si no empieza el día 1 (del 2 al 31)", () => {
    expect(puedeElegirMesPrimeraCuota("2026-12-01")).toBe(false);
    for (const d of ["02", "10", "15", "16", "31"]) expect(puedeElegirMesPrimeraCuota(`2026-12-${d}`)).toBe(true);
    expect(puedeElegirMesPrimeraCuota("2027-02-29")).toBe(false); // no existe
    expect(puedeElegirMesPrimeraCuota(null)).toBe(false);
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
    for (const inicio of [
      "2026-12-02",
      "2026-12-10",
      "2026-12-15",
      "2026-12-16",
      "2026-12-20",
      "2026-12-31",
      "2027-02-02",
      "2027-02-20",
      "2028-02-29",
      "2027-04-16",
    ]) {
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

  it("«mes siguiente» (cualquier día del 2 al 31): mes de inicio a 0 y 12 cuotas enteras desde el siguiente", () => {
    for (const inicio of ["2026-12-02", "2026-12-10", "2026-12-20", "2026-12-31"]) {
      for (const primera of [0, 2000, CUOTA]) {
        expect(pend("2026-12", inicio, primera, true)).toBe(0);
        let mes = "2027-01";
        let total = primera;
        for (let i = 0; i < 12; i++) {
          total += pend(mes, inicio, primera, true);
          mes = mesSiguienteDe(mes);
        }
        expect(total, `${inicio} con 1ª cuota ${primera}`).toBe(12 * CUOTA);
      }
    }
  });

  it("inicio el día 1: mes entero menos la 1ª cuota, con o sin la marca", () => {
    for (const ms of [false, true]) {
      expect(pend("2026-12", "2026-12-01", CUOTA, ms)).toBe(0);
      expect(pend("2026-12", "2026-12-01", 0, ms)).toBe(CUOTA);
      expect(pend("2027-01", "2026-12-01", CUOTA, ms)).toBe(CUOTA);
    }
  });

  it("inicio el 10 con «este mes» (antes del cambio no se cobraba diciembre): prorrateo de 22 días", () => {
    expect(pend("2026-12", "2026-12-10", 0)).toBe(2129);
    expect(pend("2026-12", "2026-12-10", CUOTA)).toBe(0);
    expect(pend("2027-01", "2026-12-10", CUOTA)).toBe(2129); // 3000 − (3000 − 2129)
  });

  it("contratos que empezaron antes de diciembre de 2026: regla anterior", () => {
    expect(pend("2026-11", "2026-11-20", CUOTA)).toBe(0);
    expect(pend("2026-12", "2026-11-20", CUOTA)).toBe(CUOTA);
    expect(pend("2026-11", "2026-11-10", 0)).toBe(CUOTA);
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

  it("inicio del 2 al 15 con «este mes»: también se genera el prorrateo (sin umbral del 15)", () => {
    expect(contratoFacturableEnMes(c("2026-12-10"), "2026-12", "2026-12", "2026-12-09")).toBe(false);
    expect(contratoFacturableEnMes(c("2026-12-10"), "2026-12", "2026-12", "2026-12-10")).toBe(true);
    expect(contratoFacturableEnMes(c("2026-12-02"), "2026-12", "2026-12", "2026-12-28")).toBe(true);
  });

  it("«mes siguiente»: el mes de inicio no se genera; el siguiente, desde su día 1", () => {
    for (const inicio of ["2026-12-02", "2026-12-10", "2026-12-20"]) {
      expect(contratoFacturableEnMes(c(inicio, true), "2026-12", "2026-12", "2026-12-28")).toBe(false);
      expect(contratoFacturableEnMes(c(inicio, true), "2027-01", "2027-01", "2027-01-01")).toBe(true);
    }
    expect(contratoFacturableEnMes(c("2026-12-01"), "2026-12", "2026-12", "2026-12-28")).toBe(true);
  });

  it("antes de diciembre de 2026, el inicio del 2 al 31 sigue sin generarse (regla anterior)", () => {
    expect(contratoFacturableEnMes(c("2026-11-10"), "2026-11", "2026-12", "2026-12-04")).toBe(false);
    expect(contratoFacturableEnMes(c("2026-11-20"), "2026-11", "2026-12", "2026-12-04")).toBe(false);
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
  it("inicio el día 1: no se puede elegir; del 2 al 15, sí", () => {
    expect(estadoCambioPrimeraCuota({ ...base, fechaInicio: "2026-12-01", mesesConCuota: [] }).puede).toBe(false);
    expect(estadoCambioPrimeraCuota({ ...base, fechaInicio: "2026-12-10", mesesConCuota: [] }).puede).toBe(true);
  });
});

describe("«mes siguiente»: el contrato empieza el día 1 del mes siguiente", () => {
  it("inicio contractual", () => {
    expect(inicioContractual("2026-12-10", true)).toBe("2027-01-01");
    expect(inicioContractual("2026-12-31", true)).toBe("2027-01-01");
    expect(inicioContractual("2027-02-15", true)).toBe("2027-03-01");
    expect(inicioContractual("2026-12-10", false)).toBe("2026-12-10");
    expect(inicioContractual("2026-12-01", true)).toBe("2026-12-01"); // día 1: la marca no se aplica
    expect(inicioContractual("2026-12-10T08:00:00Z", null)).toBe("2026-12-10");
    expect(inicioContractual(null, true)).toBeNull();
    expect(inicioContractual("2027-02-30", true)).toBeNull();
  });

  it("fin de permanencia desplazado al mes siguiente (la instalación no cambia)", () => {
    const base = {
      status: "active",
      permanence_months: 12,
      service_start_date: "2026-12-10",
      fecha_inicio_acordada: "2026-12-10",
    };
    expect(finPermanencia(base)).toBe("2027-12-10");
    expect(finPermanencia({ ...base, primera_cuota_mes_siguiente: false })).toBe("2027-12-10");
    expect(finPermanencia({ ...base, primera_cuota_mes_siguiente: true })).toBe("2028-01-01");
    expect(finPermanencia({ ...base, service_start_date: "2027-01-31", primera_cuota_mes_siguiente: true })).toBe(
      "2028-02-01",
    );
    // Sin instalar aún: cuenta la acordada con la misma regla.
    expect(
      finPermanencia({ ...base, service_start_date: null, fecha_inicio_acordada: "2027-02-20", primera_cuota_mes_siguiente: true }),
    ).toBe("2028-03-01");
  });
});
