import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Fila = Record<string, unknown>;

/**
 * BD en memoria con lo justo del query builder que usa ensureMaintenanceWindow.
 * `fallos[tabla]` devuelve ese error en cualquier SELECT de la tabla cuyas
 * columnas contengan `cuandoCols`.
 */
const estado: {
  tablas: Record<string, Fila[]>;
  fallos: Record<string, { cuandoCols: string; error: { code?: string; message: string } }>;
} = { tablas: {}, fallos: {} };
let secuencia = 0;

function from(tabla: string) {
  const filtros: Array<(f: Fila) => boolean> = [];
  let cols = "";
  let insertadas: Fila[] | null = null;
  const res = () => {
    const fallo = estado.fallos[tabla];
    if (!insertadas && fallo && cols.includes(fallo.cuandoCols)) return { data: null, error: fallo.error };
    if (insertadas) return { data: insertadas, error: null };
    return { data: (estado.tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f))), error: null };
  };
  const q = {
    select(c?: string) {
      cols = c ?? "";
      return q;
    },
    eq(c: string, v: unknown) {
      filtros.push((f) => f[c] === v);
      return q;
    },
    in(c: string, v: unknown[]) {
      filtros.push((f) => v.includes(f[c]));
      return q;
    },
    order() {
      return q;
    },
    insert(v: Fila | Fila[]) {
      const filas = (Array.isArray(v) ? v : [v]).map((f) => ({ id: `n${++secuencia}`, ...f }));
      (estado.tablas[tabla] ??= []).push(...filas);
      insertadas = filas;
      return q;
    },
    maybeSingle() {
      const r = res();
      return Promise.resolve({ data: (r.data as Fila[] | null)?.[0] ?? null, error: r.error });
    },
    single() {
      return q.maybeSingle();
    },
    then(ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) {
      return Promise.resolve(res()).then(ok, ko);
    },
  };
  return q;
}

vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => ({ from }) }));
// Sin catálogo de tipos: ningún equipo es Horeca (aCandidatos lo tolera).
vi.mock("@/modules/equipos-modelo/datos", () => ({
  cargarCatalogoModelo: async () => {
    throw new Error("sin catálogo en tests");
  },
}));

import { ensureMaintenanceWindow } from "@/modules/maintenance/auto-schedule";

const CONTRATO = {
  id: "c1",
  company_id: "e1",
  customer_id: "cl1",
  status: "active",
  maintenance_included: true,
  maintenance_months_included: 48,
  maintenance_periodicity_months: 12,
  duration_months: 48,
  service_start_date: "2026-01-15",
  created_at: "2026-01-01T00:00:00Z",
};

function sembrar(opts: { porMaquina: boolean; segundaInstalada?: string | null }) {
  const linea = (id: string, orden: number, p: number): Fila => ({
    id,
    contract_id: "c1",
    display_order: orden,
    ...(opts.porMaquina
      ? {
          maintenance_included: true,
          maintenance_periodicity_months: p,
          maintenance_months_included: 48,
          maintenance_until_date: null,
          maintenance_price_cents: null,
        }
      : {
          maintenance_included: null,
          maintenance_periodicity_months: null,
          maintenance_months_included: null,
        }),
  });
  const maquina = (id: string, inst: string, li: string, p: number, installed: string): Fila => ({
    id,
    company_id: "e1",
    customer_id: "cl1",
    installation_id: inst,
    is_active: true,
    product_id: "p1",
    installed_at: installed,
    contract_item_id: opts.porMaquina ? li : null,
    mant_incluido_contrato: opts.porMaquina ? true : null,
    mant_periodicidad_meses: opts.porMaquina ? p : null,
    mant_meses_incluidos: opts.porMaquina ? 48 : null,
    mant_hasta: null,
    mant_precio_contrato_cents: null,
    parent_equipment_id: null,
    pack_role: null,
    tipo_equipo: null,
  });
  estado.tablas = {
    contracts: [{ ...CONTRATO }],
    customers: [{ id: "cl1", is_active: true }],
    contract_items: [linea("l1", 0, 12), linea("l2", 1, 6)],
    installations: [
      { id: "i1", company_id: "e1", contract_id: "c1" },
      { id: "i2", company_id: "e1", contract_id: "c1" },
    ],
    customer_equipment: [
      maquina("m1", "i1", "l1", 12, "2026-01-15"),
      ...(opts.segundaInstalada === null
        ? []
        : [maquina("m2", "i2", "l2", 6, opts.segundaInstalada ?? "2026-01-15")]),
    ],
    maintenance_jobs: [],
  };
  estado.fallos = {};
}

const visitas = () => (estado.tablas.maintenance_jobs ?? []) as Fila[];
const dia = (iso: unknown) =>
  new Date(String(iso)).toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });

describe("ensureMaintenanceWindow: camino por contrato o por máquina", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-16T09:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("contrato EXISTENTE (líneas sin condiciones): serie del contrato de siempre, una sola máquina", async () => {
    sembrar({ porMaquina: false });
    const n = await ensureMaintenanceWindow("c1", 12);
    expect(n).toBe(1);
    expect(visitas().map((v) => dia(v.scheduled_at))).toEqual(["2027-01-15"]);
    expect(visitas()[0]!.contract_id).toBe("c1");
    // Segunda pasada del cron: nada nuevo.
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(0);
  });

  it("sin la migración (columna inexistente): el de siempre", async () => {
    sembrar({ porMaquina: false });
    estado.fallos.contract_items = {
      cuandoCols: "maintenance_included",
      error: { code: "42703", message: "column contract_items.maintenance_included does not exist" },
    };
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(1);
  });

  it("contrato NUEVO: cada máquina su serie anclada al inicio del contrato; idempotente", async () => {
    sembrar({ porMaquina: true });
    const n = await ensureMaintenanceWindow("c1", 12);
    expect(n).toBe(3);
    const porMaquina = (id: string) =>
      visitas()
        .filter((v) => v.customer_equipment_id === id)
        .map((v) => dia(v.scheduled_at));
    expect(porMaquina("m1")).toEqual(["2027-01-15"]);
    expect(porMaquina("m2")).toEqual(["2026-07-15", "2027-01-15"]);
    expect(visitas().every((v) => v.contract_id === "c1" && v.kind === "contracted")).toBe(true);
    // Cron al día siguiente y al otro: ni una más.
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(0);
    vi.setSystemTime(new Date("2026-01-17T09:00:00Z"));
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(0);
  });

  it("2ª instalación más tarde: sus visitas siguen el calendario del contrato y no duplican las de la 1ª", async () => {
    sembrar({ porMaquina: true, segundaInstalada: null });
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(1); // solo m1
    // Se instala m2 el 1 de agosto (contrato por dirección).
    estado.tablas.customer_equipment!.push({
      ...estado.tablas.customer_equipment![0]!,
      id: "m2",
      installation_id: "i2",
      contract_item_id: "l2",
      mant_periodicidad_meses: 6,
      installed_at: "2026-08-01",
    });
    vi.setSystemTime(new Date("2026-08-01T12:00:00Z"));
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(2);
    const m2 = visitas().filter((v) => v.customer_equipment_id === "m2").map((v) => dia(v.scheduled_at));
    // Nada en julio de 2026 (antes de instalarla); enero y julio, anclados al día 15.
    expect(m2).toEqual(["2027-01-15", "2027-07-15"]);
    expect(visitas().filter((v) => v.customer_equipment_id === "m1")).toHaveLength(1);
  });

  it("una visita movida por la oficina no se vuelve a crear", async () => {
    sembrar({ porMaquina: true });
    await ensureMaintenanceWindow("c1", 12);
    const v = visitas().find((x) => x.customer_equipment_id === "m1")!;
    v.scheduled_at = "2027-02-20T09:00:00.000Z"; // la original se conserva
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(0);
  });

  it("si no se puede leer el camino (fallo de red), no se crea nada en esa pasada", async () => {
    sembrar({ porMaquina: true });
    estado.fallos.contract_items = { cuandoCols: "maintenance_included", error: { message: "fetch failed" } };
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(0);
    expect(visitas()).toHaveLength(0);
  });

  it("la máquina sin condiciones copiadas usa las de su línea", async () => {
    sembrar({ porMaquina: true });
    const m2 = estado.tablas.customer_equipment!.find((m) => m.id === "m2")!;
    m2.mant_incluido_contrato = null;
    m2.mant_periodicidad_meses = null;
    expect(await ensureMaintenanceWindow("c1", 12)).toBe(3);
  });
});
