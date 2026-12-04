import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/config/fiscal/load", () => ({ loadFiscalSettings: vi.fn() }));

import {
  cuotaPendienteTrasPrimeraCuota,
  diaDeFecha,
  mesDeFecha,
  mesDeLaPrimeraCuota,
  mesSiguienteDe,
  primeraCuotaMesSiguienteAGuardar,
  puedeElegirMesPrimeraCuota,
} from "./primera-cuota";
import { registrarCuotaMensualContrato } from "./create-core";

describe("cuotaPendienteTrasPrimeraCuota", () => {
  const base = { monthlyCents: 3290, primeraCuotaCents: 3290 };

  it("contrato que empieza el día 1: el mes de inicio ya está pagado con la 1ª cuota", () => {
    expect(cuotaPendienteTrasPrimeraCuota({ ...base, monthLabel: "2026-12", serviceStartDate: "2026-12-01" })).toBe(0);
  });

  it("los meses siguientes se cobran enteros", () => {
    expect(cuotaPendienteTrasPrimeraCuota({ ...base, monthLabel: "2027-01", serviceStartDate: "2026-12-01" })).toBe(3290);
  });

  it("sin 1ª cuota no cambia nada", () => {
    expect(
      cuotaPendienteTrasPrimeraCuota({ monthlyCents: 3290, primeraCuotaCents: 0, monthLabel: "2026-12", serviceStartDate: "2026-12-01" }),
    ).toBe(3290);
  });

  it("1ª cuota solo de una línea: se cobra el resto del mes de inicio", () => {
    expect(
      cuotaPendienteTrasPrimeraCuota({ monthlyCents: 5000, primeraCuotaCents: 3290, monthLabel: "2026-12", serviceStartDate: "2026-12-01" }),
    ).toBe(1710);
  });

  it("sin fecha de inicio no descuenta (como siempre)", () => {
    expect(cuotaPendienteTrasPrimeraCuota({ ...base, monthLabel: "2026-12", serviceStartDate: null })).toBe(3290);
  });

  it("mesDeFecha", () => {
    expect(mesDeFecha("2026-12-01")).toBe("2026-12");
    expect(mesDeFecha("2026-12-01T10:00:00Z")).toBe("2026-12");
    expect(mesDeFecha(null)).toBeNull();
  });
});

type Fila = Record<string, unknown>;
function bd(tablas: Record<string, Fila[]>) {
  const insertadas: string[] = [];
  return {
    insertadas,
    from(tabla: string) {
      const filtros: Array<(f: Fila) => boolean> = [];
      const datos = () => (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
      const q = {
        select: () => q,
        insert() {
          insertadas.push(tabla);
          return q;
        },
        single: async () => ({ data: null, error: { message: "no debería insertar" } }),
        eq(c: string, v: unknown) {
          filtros.push((f) => f[c] === v);
          return q;
        },
        is: () => q,
        not: () => q,
        ilike(c: string, patron: string) {
          const prefijo = patron.replace(/%/g, "");
          const partes = patron.split("%").filter(Boolean);
          filtros.push((f) =>
            patron.startsWith("1ª")
              ? String(f[c]).startsWith(prefijo)
              : partes.every((p) => String(f[c]).includes(p)),
          );
          return q;
        },
        maybeSingle: async () => ({ data: datos()[0] ?? null, error: null }),
        then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
          return Promise.resolve({ data: datos(), count: datos().length, error: null }).then(ok, ko);
        },
      };
      return q;
    },
  };
}

describe("registrarCuotaMensualContrato con 1ª cuota", () => {
  it("no genera la cuota del mes de inicio si la 1ª cuota la cubre", async () => {
    const db = bd({
      invoices: [],
      contracts: [{ id: "c1", company_id: "co", service_start_date: "2026-12-01" }],
      contract_payments: [
        { contract_id: "c1", company_id: "co", concept: "1ª cuota · Ósmosis", amount_cents: 3290, status: "validated" },
      ],
    });
    const r = await registrarCuotaMensualContrato({
      admin: db,
      companyId: "co",
      contract: { id: "c1", customer_id: "cli", monthly_cents: 3290 },
      monthLabel: "2026-12",
    });
    expect(r).toEqual({ estado: "omitida", motivo: "mes cubierto por la 1ª cuota cobrada al firmar" });
    expect(db.insertadas).toEqual([]);
  });

  it("una 1ª cuota cancelada no cubre nada", async () => {
    const db = bd({
      invoices: [],
      contracts: [{ id: "c1", company_id: "co", service_start_date: "2026-12-01" }],
      contract_payments: [
        { contract_id: "c1", company_id: "co", concept: "1ª cuota · Ósmosis", amount_cents: 3290, status: "cancelled" },
      ],
    });
    // Sigue adelante hacia la factura (aquí falla al cargar el contrato de la
    // BD de juguete): lo que importa es que NO la omite.
    const r = await registrarCuotaMensualContrato({
      admin: db,
      companyId: "co",
      contract: { id: "c1", customer_id: "cli", monthly_cents: 3290 },
      monthLabel: "2026-12",
    }).catch((e: unknown) => ({ estado: "error", e }));
    expect((r as { estado: string }).estado).not.toBe("omitida");
  });
});

describe("1ª cuota este mes / el mes siguiente (inicio cualquier día salvo el 1)", () => {
  it("se puede elegir siempre que no empiece el día 1", () => {
    expect(puedeElegirMesPrimeraCuota("2026-12-02")).toBe(true);
    expect(puedeElegirMesPrimeraCuota("2026-12-15")).toBe(true);
    expect(puedeElegirMesPrimeraCuota("2026-12-16")).toBe(true);
    expect(puedeElegirMesPrimeraCuota("2026-12-01")).toBe(false);
    expect(puedeElegirMesPrimeraCuota("2026-12-31")).toBe(true);
    expect(puedeElegirMesPrimeraCuota("2027-02-28")).toBe(true);
    expect(puedeElegirMesPrimeraCuota("2027-02-29")).toBe(false); // no existe
    expect(puedeElegirMesPrimeraCuota("2028-02-29")).toBe(true);
    expect(puedeElegirMesPrimeraCuota(null)).toBe(false);
    expect(diaDeFecha("2026-04-31")).toBeNull();
  });

  it("lo que se guarda: true solo si se eligió y no empieza el día 1", () => {
    expect(primeraCuotaMesSiguienteAGuardar("2026-12-16", true)).toBe(true);
    expect(primeraCuotaMesSiguienteAGuardar("2026-12-15", true)).toBe(true);
    expect(primeraCuotaMesSiguienteAGuardar("2026-12-02", true)).toBe(true);
    expect(primeraCuotaMesSiguienteAGuardar("2026-12-01", true)).toBe(false);
    expect(primeraCuotaMesSiguienteAGuardar("2026-12-20", false)).toBe(false);
    expect(primeraCuotaMesSiguienteAGuardar(null, true)).toBe(false);
  });

  it("mes siguiente cruza de año y de febrero", () => {
    expect(mesSiguienteDe("2026-12")).toBe("2027-01");
    expect(mesSiguienteDe("2027-01")).toBe("2027-02");
    expect(mesSiguienteDe("2027-02")).toBe("2027-03");
  });

  it("mes que paga la 1ª cuota", () => {
    expect(mesDeLaPrimeraCuota("2026-12-20", false)).toBe("2026-12");
    expect(mesDeLaPrimeraCuota("2026-12-20", true)).toBe("2027-01");
    expect(mesDeLaPrimeraCuota("2026-12-15", true)).toBe("2027-01");
    // Día 1: la marca no cuenta.
    expect(mesDeLaPrimeraCuota("2026-12-01", true)).toBe("2026-12");
    expect(mesDeLaPrimeraCuota("2027-01-31", true)).toBe("2027-02");
    expect(mesDeLaPrimeraCuota("2027-02-28", true)).toBe("2027-03");
    expect(mesDeLaPrimeraCuota(null, true)).toBeNull();
  });

  const cuota = (monthLabel: string, serviceStartDate: string, mesSiguiente: boolean, primera = 3290) =>
    cuotaPendienteTrasPrimeraCuota({
      monthLabel,
      serviceStartDate,
      monthlyCents: 3290,
      primeraCuotaCents: primera,
      primeraCuotaMesSiguiente: mesSiguiente,
    });

  it("«este mes» (por defecto): diciembre en parte proporcional y lo que sobra de la 1ª cuota, de enero", () => {
    // 3290 × 12/31 = 1273,5 → 1274; la 1ª cuota (3290) lo cubre y sobran 2016.
    expect(cuota("2026-12", "2026-12-20", false)).toBe(0);
    expect(cuota("2027-01", "2026-12-20", false)).toBe(1274);
    expect(cuota("2027-02", "2026-12-20", false)).toBe(3290);
  });

  it("«mes siguiente»: el mes de inicio no se cobra y la 1ª cuota paga el siguiente", () => {
    expect(cuota("2026-12", "2026-12-20", true)).toBe(0);
    expect(cuota("2027-01", "2026-12-20", true)).toBe(0);
    expect(cuota("2027-02", "2026-12-20", true)).toBe(3290);
  });

  it("«mes siguiente» con 1ª cuota parcial: el siguiente se cobra solo la diferencia", () => {
    expect(cuota("2027-01", "2026-12-20", true, 2000)).toBe(1290);
  });

  it("«mes siguiente» sin 1ª cuota cobrada: el mes de inicio sigue sin cobrarse y el siguiente va entero", () => {
    expect(cuota("2026-12", "2026-12-20", true, 0)).toBe(0);
    expect(cuota("2027-01", "2026-12-20", true, 0)).toBe(3290);
  });

  it("día 1 con la marca puesta: se ignora (mes entero)", () => {
    expect(cuota("2026-12", "2026-12-01", true)).toBe(0);
    expect(cuota("2027-01", "2026-12-01", true)).toBe(3290);
    expect(cuota("2026-12", "2026-12-01", true, 0)).toBe(3290);
  });

  it("fin de mes y febrero", () => {
    expect(cuota("2027-01", "2027-01-31", true)).toBe(0);
    expect(cuota("2027-02", "2027-01-31", true)).toBe(0);
    expect(cuota("2027-03", "2027-01-31", true)).toBe(3290);
    expect(cuota("2027-02", "2027-02-28", true)).toBe(0);
    expect(cuota("2027-03", "2027-02-28", true)).toBe(0);
    expect(cuota("2027-04", "2027-02-28", true)).toBe(3290);
  });

  it("ni se cobra dos veces ni se salta un mes: un año completo cuadra", () => {
    // Lo cobrado (1ª cuota + cuotas) cubre exactamente los meses de servicio
    // facturables: 12 meses desde el que paga la 1ª cuota.
    for (const mesSiguiente of [false, true]) {
      const inicio = "2026-12-20";
      const primerMes = mesDeLaPrimeraCuota(inicio, mesSiguiente)!;
      let mes = primerMes;
      let total = 3290; // la 1ª cuota cobrada al firmar
      for (let i = 0; i < 12; i++) {
        total += cuota(mes, inicio, mesSiguiente);
        mes = mesSiguienteDe(mes);
      }
      // «Este mes»: 12 días de diciembre (1274) + 11 meses completos;
      // «mes siguiente»: 12 meses completos desde enero.
      expect(total).toBe(mesSiguiente ? 12 * 3290 : 1274 + 11 * 3290);
      // Y el mes de inicio, con «mes siguiente», no suma nada aparte.
      if (mesSiguiente) expect(cuota("2026-12", inicio, true)).toBe(0);
    }
  });
});

describe("registrarCuotaMensualContrato con 1ª cuota del mes siguiente", () => {
  const datos = (mesSiguiente: boolean | undefined) =>
    bd({
      invoices: [],
      contracts: [
        {
          id: "c1",
          company_id: "co",
          service_start_date: "2026-12-20",
          ...(mesSiguiente === undefined ? {} : { primera_cuota_mes_siguiente: mesSiguiente }),
        },
      ],
      contract_payments: [
        { contract_id: "c1", company_id: "co", concept: "1ª cuota · Ósmosis", amount_cents: 3290, status: "validated" },
      ],
    });
  const registrar = (db: ReturnType<typeof bd>, monthLabel: string) =>
    registrarCuotaMensualContrato({
      admin: db,
      companyId: "co",
      contract: { id: "c1", customer_id: "cli", monthly_cents: 3290 },
      monthLabel,
    }).catch((e: unknown) => ({ estado: "error", e }));

  it("omite el mes de inicio y el siguiente (cubierto); no inserta nada", async () => {
    const db = datos(true);
    expect((await registrar(db, "2026-12")) as { estado: string }).toMatchObject({ estado: "omitida" });
    expect((await registrar(db, "2027-01")) as { estado: string }).toMatchObject({ estado: "omitida" });
    expect(db.insertadas).toEqual([]);
  });

  it("el mes después del cubierto sigue adelante (no se omite)", async () => {
    const r = await registrar(datos(true), "2027-02");
    expect((r as { estado: string }).estado).not.toBe("omitida");
  });

  it("sin la marca (o sin la columna) el siguiente al de inicio se cobra como siempre", async () => {
    for (const marca of [false, undefined]) {
      const r = await registrar(datos(marca), "2027-01");
      expect((r as { estado: string }).estado).not.toBe("omitida");
    }
  });
});
