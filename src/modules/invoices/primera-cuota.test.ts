import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/config/fiscal/load", () => ({ loadFiscalSettings: vi.fn() }));

import { cuotaPendienteTrasPrimeraCuota, mesDeFecha } from "./primera-cuota";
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
