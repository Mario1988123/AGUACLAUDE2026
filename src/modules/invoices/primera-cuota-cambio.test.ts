import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  cuotaPendienteTrasPrimeraCuota,
  estadoCambioPrimeraCuota,
  fechaInicioParaPrimeraCuota,
  nombreMesConAnyo,
} from "./primera-cuota";
import { mesesConCuotaGenerada } from "@/modules/contracts/primera-cuota-servidor";

const base = {
  fechaInicio: "2026-12-20",
  status: "active",
  planType: "rental",
  monthlyCents: 3000,
  esAdmin: true,
  mesesConCuota: [] as string[],
};

describe("estadoCambioPrimeraCuota (cambiar la 1ª cuota ya firmado)", () => {
  it("admin, inicio que no es día 1 y sin cuotas: se puede, con mes de inicio y siguiente", () => {
    expect(estadoCambioPrimeraCuota(base)).toEqual({ puede: true, mesInicio: "2026-12", mesSiguiente: "2027-01" });
  });

  it("no admin: no se puede (sin bloqueo por cuota)", () => {
    const r = estadoCambioPrimeraCuota({ ...base, esAdmin: false });
    expect(r.puede).toBe(false);
    if (!r.puede) expect(r.bloqueadaPorCuota).toBe(false);
  });

  it("inicio el día 1 o sin fecha: no aplica; el 15 ya sí", () => {
    expect(estadoCambioPrimeraCuota({ ...base, fechaInicio: "2026-12-15" }).puede).toBe(true);
    expect(estadoCambioPrimeraCuota({ ...base, fechaInicio: "2026-12-01" }).puede).toBe(false);
    expect(estadoCambioPrimeraCuota({ ...base, fechaInicio: null }).puede).toBe(false);
  });

  it("sin cuota mensual o al contado: no aplica", () => {
    expect(estadoCambioPrimeraCuota({ ...base, planType: "cash" }).puede).toBe(false);
    expect(estadoCambioPrimeraCuota({ ...base, monthlyCents: 0 }).puede).toBe(false);
    expect(estadoCambioPrimeraCuota({ ...base, monthlyCents: null }).puede).toBe(false);
    expect(estadoCambioPrimeraCuota({ ...base, planType: "renting" }).puede).toBe(true);
  });

  it("cancelado o terminado: no", () => {
    expect(estadoCambioPrimeraCuota({ ...base, status: "cancelled" }).puede).toBe(false);
    expect(estadoCambioPrimeraCuota({ ...base, status: "completed" }).puede).toBe(false);
  });

  it("con la cuota del mes de inicio generada: bloqueada con motivo", () => {
    const r = estadoCambioPrimeraCuota({ ...base, mesesConCuota: ["2026-12"] });
    expect(r).toMatchObject({ puede: false, bloqueadaPorCuota: true });
    if (!r.puede) expect(r.motivo).toContain("diciembre de 2026");
  });

  it("con la cuota del mes siguiente generada (cambia de año): bloqueada", () => {
    const r = estadoCambioPrimeraCuota({ ...base, mesesConCuota: ["2027-01"] });
    expect(r).toMatchObject({ puede: false, bloqueadaPorCuota: true });
    if (!r.puede) expect(r.motivo).toContain("enero de 2027");
  });

  it("cuotas de otros meses no bloquean", () => {
    expect(estadoCambioPrimeraCuota({ ...base, mesesConCuota: ["2026-11", "2027-02"] }).puede).toBe(true);
  });

  it("el bloqueo por cuota se avisa también a quien no es admin", () => {
    const r = estadoCambioPrimeraCuota({ ...base, esAdmin: false, mesesConCuota: ["2026-12"] });
    expect(r).toMatchObject({ puede: false, bloqueadaPorCuota: true });
  });
});

describe("cambiar antes de generar no cobra doble ni salta meses", () => {
  // 1ª cuota de 30 € cobrada al firmar, cuota de 30 €, inicio el 20-12.
  const cobrado = (mesSiguiente: boolean) =>
    ["2026-12", "2027-01", "2027-02"].map((m) =>
      cuotaPendienteTrasPrimeraCuota({
        monthLabel: m,
        serviceStartDate: "2026-12-20",
        monthlyCents: 3000,
        primeraCuotaCents: 3000,
        primeraCuotaMesSiguiente: mesSiguiente,
      }),
    );
  it("lo que genera el cron depende solo de la elección vigente al generar", () => {
    // Este mes: diciembre va en parte proporcional (20–31: 3000 × 12/31 =
    // 1161); la 1ª cuota lo cubre y lo que sobra (1839) se descuenta de enero.
    expect(cobrado(false)).toEqual([0, 1161, 3000]);
    // Mes siguiente: diciembre gratis; la 1ª cuota paga enero; febrero completo.
    expect(cobrado(true)).toEqual([0, 0, 3000]);
  });
});

describe("fechaInicioParaPrimeraCuota", () => {
  it("manda service_start_date; si no, la acordada", () => {
    expect(fechaInicioParaPrimeraCuota({ service_start_date: "2026-12-20", fecha_inicio_acordada: "2027-01-01" })).toBe(
      "2026-12-20",
    );
    expect(fechaInicioParaPrimeraCuota({ service_start_date: "2026-12-20T00:00:00+00:00" })).toBe("2026-12-20");
    expect(fechaInicioParaPrimeraCuota({ service_start_date: null, fecha_inicio_acordada: "2026-12-18" })).toBe(
      "2026-12-18",
    );
    expect(fechaInicioParaPrimeraCuota({})).toBeNull();
  });
  it("nombreMesConAnyo", () => {
    expect(nombreMesConAnyo("2027-01")).toBe("enero de 2027");
  });
});

describe("mesesConCuotaGenerada", () => {
  function adminFalso(datos: Record<string, unknown[]>) {
    const filtros: Array<[string, string, unknown]> = [];
    return {
      filtros,
      from(tabla: string) {
        const q: Record<string, unknown> = {};
        const encadenar = (nombre: string) => (col: string, val: unknown) => {
          filtros.push([tabla, `${nombre}:${col}`, val]);
          return q;
        };
        for (const n of ["select", "eq", "in", "not", "is", "ilike"]) q[n] = encadenar(n);
        q.then = (res: (v: unknown) => unknown) => res({ data: datos[tabla] ?? [], error: null });
        return q;
      },
    };
  }

  it("junta facturas, cobros gestionados y wallet de los meses pedidos", async () => {
    const admin = adminFalso({
      invoices: [{ billing_period: "2026-12" }],
      contract_payments: [
        { concept: "Cuota mensual · 2027-01", status: "pending", notes: null },
        { concept: "Cuota mensual · 2027-03", status: "pending", notes: null },
      ],
      wallet_entries: [],
    });
    const r = await mesesConCuotaGenerada(admin, "emp", "c1", ["2026-12", "2027-01"]);
    expect(r).toEqual(["2026-12", "2027-01"]);
    // Siempre filtrado por empresa en las tres tablas.
    for (const t of ["invoices", "contract_payments", "wallet_entries"]) {
      expect(admin.filtros).toContainEqual([t, "eq:company_id", "emp"]);
    }
  });

  it("un cobro cancelado para regenerar no cuenta; un wallet vivo sí", async () => {
    const admin = adminFalso({
      invoices: [],
      contract_payments: [
        { concept: "Cuota mensual · 2026-12", status: "cancelled", notes: "anulada [regenerar cuota]" },
      ],
      wallet_entries: [
        { concept: "Cuota mensual 2027-01", status: "pending" },
        { concept: "Cuota mensual 2026-12", status: "cancelled" },
      ],
    });
    expect(await mesesConCuotaGenerada(admin, "emp", "c1", ["2026-12", "2027-01"])).toEqual(["2027-01"]);
  });
});
