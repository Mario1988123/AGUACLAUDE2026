import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/config/fiscal/load", () => ({
  loadFiscalSettings: vi.fn(async () => ({ invoice_default_iva: 21 })),
}));

import {
  TADOSSI_AUTOMATICO_DESDE,
  cuotaSePasaPorTadossi,
  esContratoDomiciliado,
  estadoCuota,
  filaHistorial,
  limpiarMotivo,
  ordenarHistorial,
  puedeMarcarCobrada,
  puedeMarcarImpagada,
  totalesHistorial,
  transicionCobro,
  transicionImpago,
} from "./cuotas-estado";
import { registrarCuotaMensualContrato } from "./create-core";
import { evaluarRiesgo, senalesVacias } from "@/modules/customers/riesgo";

const AHORA = "2027-01-01T06:00:00.000Z";

describe("estadoCuota", () => {
  it("cada combinación guardada da su estado", () => {
    expect(estadoCuota({ status: "validated", pasada_tadossi_at: AHORA })).toBe("tadossi");
    expect(estadoCuota({ status: "validated" })).toBe("cobrada");
    expect(estadoCuota({ status: "collected_pending_validation" })).toBe("cobrada");
    expect(estadoCuota({ status: "pending" })).toBe("pendiente");
    expect(estadoCuota({ status: "rejected", impagada_at: AHORA, pasada_tadossi_at: AHORA })).toBe("impagada");
    expect(estadoCuota({ status: "pending", impagada_at: AHORA })).toBe("impagada");
    expect(estadoCuota({ status: "validated", impagada_at: AHORA, pasada_tadossi_at: AHORA })).toBe("regularizada");
    expect(estadoCuota({ status: "cancelled", impagada_at: AHORA })).toBe("anulada");
  });

  it("qué se puede marcar desde cada estado", () => {
    expect(puedeMarcarImpagada("tadossi")).toBe(true);
    expect(puedeMarcarImpagada("pendiente")).toBe(true);
    expect(puedeMarcarImpagada("impagada")).toBe(false);
    expect(puedeMarcarImpagada("anulada")).toBe(false);
    expect(puedeMarcarCobrada("impagada")).toBe(true);
    expect(puedeMarcarCobrada("pendiente")).toBe(true);
    expect(puedeMarcarCobrada("tadossi")).toBe(false);
    expect(puedeMarcarCobrada("cobrada")).toBe(false);
  });
});

describe("domiciliación (Tadossi)", () => {
  it("vacío o direct_debit = domiciliado; transferencia no", () => {
    expect(esContratoDomiciliado(null)).toBe(true);
    expect(esContratoDomiciliado(undefined)).toBe(true);
    expect(esContratoDomiciliado("direct_debit")).toBe(true);
    expect(esContratoDomiciliado("transfer")).toBe(false);
  });

  it("solo desde el mes de arranque: nada de cobros retroactivos", () => {
    expect(TADOSSI_AUTOMATICO_DESDE).toBe("2026-12");
    expect(cuotaSePasaPorTadossi({ metodoRecurrente: null, mes: "2026-11" })).toBe(false);
    expect(cuotaSePasaPorTadossi({ metodoRecurrente: null, mes: "2026-12" })).toBe(true);
    expect(cuotaSePasaPorTadossi({ metodoRecurrente: "transfer", mes: "2027-01" })).toBe(false);
  });
});

describe("transiciones", () => {
  it("impago desde Tadossi: rechazada, con quién y motivo", () => {
    const t = transicionImpago({ status: "validated", pasada_tadossi_at: AHORA }, { ahora: AHORA, usuarioId: "lara", motivo: "  Saldo   insuficiente " });
    expect(t).toEqual({
      ok: true,
      desde: "tadossi",
      update: {
        status: "rejected",
        impagada_at: AHORA,
        impagada_por: "lara",
        impago_motivo: "Saldo insuficiente",
        cobrada_manual_metodo: null,
      },
    });
  });

  it("dos veces impagada = error (sin pisar la fecha)", () => {
    const t = transicionImpago({ status: "rejected", impagada_at: AHORA }, { ahora: AHORA, usuarioId: "lara" });
    expect(t.ok).toBe(false);
  });

  it("una anulada no se marca", () => {
    expect(transicionImpago({ status: "cancelled" }, { ahora: AHORA, usuarioId: "lara" }).ok).toBe(false);
    expect(transicionCobro({ status: "cancelled" }, { ahora: AHORA, usuarioId: "lara", metodo: "cash" }).ok).toBe(false);
  });

  it("cobro de una impagada: validada con método; queda como «devuelta, cobrada después»", () => {
    const p = { status: "rejected", impagada_at: AHORA, pasada_tadossi_at: AHORA };
    const t = transicionCobro(p, { ahora: AHORA, usuarioId: "lara", metodo: "bizum" });
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    expect(t.update).toMatchObject({ status: "validated", cobrada_manual_metodo: "bizum", validated_by_user_id: "lara" });
    expect(estadoCuota({ ...p, ...(t.update as { status: string }) })).toBe("regularizada");
  });

  it("cobro: método obligatorio y válido; una cobrada no se vuelve a cobrar", () => {
    expect(transicionCobro({ status: "rejected", impagada_at: AHORA }, { ahora: AHORA, usuarioId: "l", metodo: "cheque" }).ok).toBe(false);
    expect(transicionCobro({ status: "validated", pasada_tadossi_at: AHORA }, { ahora: AHORA, usuarioId: "l", metodo: "cash" }).ok).toBe(false);
  });

  it("motivo opcional y acotado", () => {
    expect(limpiarMotivo("")).toBeNull();
    expect(limpiarMotivo(null)).toBeNull();
    expect(limpiarMotivo("x".repeat(600))).toHaveLength(500);
  });
});

describe("historial", () => {
  const nombres = new Map([["lara", "Lara"]]);
  it("quién y fecha según el estado; totales; orden por mes", () => {
    const filas = ordenarHistorial([
      filaHistorial(
        { id: "a", concept: "Cuota mensual · 2026-12", amount_cents: 3290, status: "validated", periodo: "2026-12", created_at: AHORA, pasada_tadossi_at: AHORA },
        nombres,
      ),
      filaHistorial(
        {
          id: "b",
          concept: "Cuota mensual · 2027-01",
          amount_cents: 3290,
          status: "rejected",
          created_at: AHORA,
          impagada_at: "2027-01-08T10:00:00Z",
          impagada_por: "lara",
          impago_motivo: "Devuelta por el banco",
        },
        nombres,
      ),
      filaHistorial({ id: "c", concept: "Cuota mensual · 2027-02", amount_cents: 3290, status: "pending", periodo: "2027-02", created_at: AHORA }, nombres),
    ]);
    expect(filas.map((f) => f.periodo)).toEqual(["2027-02", "2027-01", "2026-12"]);
    expect(filas[1]).toMatchObject({ estado: "impagada", quien: "Lara", motivo: "Devuelta por el banco", periodo: "2027-01" });
    expect(filas[2]).toMatchObject({ estado: "tadossi", quien: "Automático (Tadossi)" });
    expect(totalesHistorial(filas)).toEqual({ cobrado_cents: 3290, pendiente_cents: 3290, impagado_cents: 3290, impagadas: 1 });
  });
});

describe("riesgo: las cuotas impagadas cuentan", () => {
  it("suma los puntos de impago una sola vez y explica el motivo", () => {
    const solo = evaluarRiesgo({ ...senalesVacias(), cuotasImpagadas: 2 });
    expect(solo.puntos).toBe(30);
    expect(solo.motivos).toEqual(["2 cuotas impagadas"]);
    const ambos = evaluarRiesgo({ ...senalesVacias(), cuotasImpagadas: 1, impagosEnMano: 1 });
    expect(ambos.puntos).toBe(30);
    expect(ambos.motivos).toEqual(["Un cobro en mano vencido", "Una cuota impagada"]);
  });
});

// ---------------------------------------------------------------------------
// Generación: BD de juguete con el índice único (contrato, periodo).
// ---------------------------------------------------------------------------

type Fila = Record<string, unknown>;
function bd(tablas: Record<string, Fila[]>) {
  const insertadas: Array<{ tabla: string; fila: Fila }> = [];
  let n = 0;
  return {
    insertadas,
    tablas,
    from(tabla: string) {
      const filtros: Array<(f: Fila) => boolean> = [];
      let nueva: Fila | null = null;
      const datos = () => (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
      const q = {
        select: () => q,
        is: () => q,
        not: () => q,
        in: () => q,
        eq(c: string, v: unknown) {
          filtros.push((f) => f[c] === v);
          return q;
        },
        ilike(c: string, patron: string) {
          const partes = patron.split("%").filter(Boolean);
          filtros.push((f) => partes.every((p) => String(f[c] ?? "").toLowerCase().includes(p.toLowerCase())));
          return q;
        },
        insert(fila: Fila) {
          nueva = { id: `id${++n}`, ...fila };
          return q;
        },
        single: async () => {
          if (!nueva) return { data: null, error: { message: "sin insert" } };
          const fila = nueva;
          if (
            tabla === "contract_payments" &&
            fila.periodo &&
            (tablas[tabla] ?? []).some((f) => f.contract_id === fila.contract_id && f.periodo === fila.periodo && f.status !== "cancelled")
          ) {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
          (tablas[tabla] ??= []).push(fila);
          insertadas.push({ tabla, fila });
          return { data: { id: fila.id }, error: null };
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

function contrato(extra: Fila = {}): Fila {
  return {
    id: "c1",
    company_id: "co",
    customer_id: "cli",
    plan_type: "rental",
    financier_id: null,
    reference_code: "C-1",
    customer_snapshot: { party_kind: "individual" },
    payment_method_recurring: null,
    service_start_date: "2026-10-01",
    primera_cuota_mes_siguiente: false,
    ...extra,
  };
}

const registrar = (db: ReturnType<typeof bd>, monthLabel: string, monthly = 3290) =>
  registrarCuotaMensualContrato({
    admin: db,
    companyId: "co",
    contract: { id: "c1", customer_id: "cli", monthly_cents: monthly },
    monthLabel,
    ahora: new Date(AHORA),
  });

describe("registrarCuotaMensualContrato: contrato domiciliado", () => {
  it("la cuota nace «Pasada por Tadossi»: cobrada, sin factura ni cartera", async () => {
    const db = bd({ invoices: [], contracts: [contrato()], contract_payments: [] });
    const r = await registrar(db, "2027-01");
    expect(r).toMatchObject({ estado: "creada", tadossi: true, invoice_id: null, wallet_entry_id: null, total_cents: 3290 });
    expect(db.insertadas.map((i) => i.tabla)).toEqual(["contract_payments"]);
    expect(db.insertadas[0]!.fila).toMatchObject({
      concept: "Cuota mensual · 2027-01",
      status: "validated",
      method: "direct_debit",
      moment: "periodic",
      periodo: "2027-01",
      pasada_tadossi_at: AHORA,
      validated_at: AHORA,
      amount_cents: 3290,
    });
  });

  it("idempotente: la segunda pasada no crea nada", async () => {
    const db = bd({ invoices: [], contracts: [contrato()], contract_payments: [] });
    await registrar(db, "2027-01");
    expect(await registrar(db, "2027-01")).toEqual({ estado: "ya_existia" });
    expect(db.insertadas).toHaveLength(1);
  });

  it("carrera: si el índice único salta, no hay doble cobro", async () => {
    // Otra pasada creó la cuota entre la lectura y el insert (concepto distinto
    // para que la lectura previa no la vea).
    const db = bd({
      invoices: [],
      contracts: [contrato()],
      contract_payments: [{ id: "x", contract_id: "c1", company_id: "co", concept: "otra", periodo: "2027-01", status: "validated" }],
    });
    expect(await registrar(db, "2027-01")).toEqual({ estado: "ya_existia" });
    expect(db.insertadas).toHaveLength(0);
  });

  it("empresa: cobra la cuota con IVA, igual que la factura (100,00 € + 21 %)", async () => {
    const db = bd({ invoices: [], contracts: [contrato({ customer_snapshot: { party_kind: "company" } })], contract_payments: [] });
    const r = await registrar(db, "2027-01", 10000);
    expect(r).toMatchObject({ estado: "creada", total_cents: 12100 });
  });

  it("prorrateo del mes de inicio (del 20 al 31 de enero)", async () => {
    const db = bd({ invoices: [], contracts: [contrato({ service_start_date: "2027-01-20" })], contract_payments: [] });
    const r = await registrar(db, "2027-01", 3100);
    // 3100 × 12/31 = 1200
    expect(r).toMatchObject({ estado: "creada", total_cents: 1200, tadossi: true });
    expect(String(db.insertadas[0]!.fila.concept)).toMatch(/^Cuota mensual · 2027-01 /);
  });

  it("1ª cuota cobrada al firmar: el mes cubierto no se cobra otra vez", async () => {
    const db = bd({
      invoices: [],
      contracts: [contrato({ service_start_date: "2027-01-01" })],
      contract_payments: [{ id: "p", contract_id: "c1", company_id: "co", concept: "1ª cuota · Ósmosis", amount_cents: 3290, status: "validated" }],
    });
    expect(await registrar(db, "2027-01")).toMatchObject({ estado: "omitida" });
    expect(db.insertadas).toHaveLength(0);
  });

  it("«mes siguiente»: el mes de inicio no se cobra", async () => {
    const db = bd({
      invoices: [],
      contracts: [contrato({ service_start_date: "2027-01-20", primera_cuota_mes_siguiente: true })],
      contract_payments: [],
    });
    expect(await registrar(db, "2027-01")).toMatchObject({ estado: "omitida" });
  });

  it("renting con financiera: no se cobra al cliente", async () => {
    const db = bd({ invoices: [], contracts: [contrato({ plan_type: "renting", financier_id: "f1" })], contract_payments: [] });
    expect(await registrar(db, "2027-01")).toMatchObject({ estado: "omitida" });
    expect(db.insertadas).toHaveLength(0);
  });

  it("renting con forma de pago «Financiera» (aún sin financiera asignada): tampoco", async () => {
    const db = bd({
      invoices: [],
      contracts: [contrato({ plan_type: "renting", financier_id: null, payment_method_recurring: "financing" })],
      contract_payments: [],
    });
    expect(await registrar(db, "2027-01")).toMatchObject({ estado: "omitida" });
    expect(db.insertadas).toHaveLength(0);
  });
});

describe("registrarCuotaMensualContrato: otros casos siguen como hoy", () => {
  it("por transferencia: va por la factura (no se da por cobrada)", async () => {
    const db = bd({ invoices: [], contracts: [contrato({ payment_method_recurring: "transfer" })], contract_payments: [] });
    // La BD de juguete no sabe numerar facturas: basta con ver que NO crea
    // una cuota cobrada.
    const r = await registrar(db, "2027-01").catch((e: unknown) => ({ estado: "error", e }));
    expect((r as { estado: string }).estado).toBe("error");
    expect(db.insertadas.filter((i) => i.fila.status === "validated")).toHaveLength(0);
  });

  it("domiciliado pero de un mes anterior al arranque: tampoco se da por cobrado", async () => {
    const db = bd({ invoices: [], contracts: [contrato()], contract_payments: [] });
    const r = await registrar(db, "2026-11").catch((e: unknown) => ({ estado: "error", e }));
    expect((r as { estado: string }).estado).toBe("error");
    expect(db.insertadas.filter((i) => i.fila.status === "validated")).toHaveLength(0);
  });
});
