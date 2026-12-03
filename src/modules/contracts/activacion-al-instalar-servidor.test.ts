import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const programar = vi.fn(async () => 0);
vi.mock("@/modules/maintenance/auto-schedule", () => ({ autoScheduleMaintenanceForContract: programar }));

import { activarContratoSiYaInstalado, escribirInicioAlCerrarInstalacion } from "./activacion-al-instalar-servidor";

type Fila = Record<string, unknown>;

/** BD en memoria con lo justo del query builder (select/update/eq/in/is/limit/maybeSingle/insert). */
function bd(tablas: Record<string, Fila[]>) {
  function from(tabla: string) {
    const filtros: Array<(f: Fila) => boolean> = [];
    let cambios: Fila | null = null;
    let insertadas: Fila[] | null = null;
    const datos = () => {
      if (insertadas) return insertadas;
      const filas = (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
      if (cambios) for (const f of filas) Object.assign(f, cambios);
      return filas;
    };
    const q = {
      select: () => q,
      update(v: Fila) {
        cambios = v;
        return q;
      },
      insert(v: Fila | Fila[]) {
        insertadas = Array.isArray(v) ? v : [v];
        (tablas[tabla] ??= []).push(...insertadas);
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
      is(c: string, v: unknown) {
        filtros.push((f) => (f[c] ?? null) === v);
        return q;
      },
      limit: () => q,
      maybeSingle: async () => ({ data: datos()[0] ?? null, error: null }),
      then(ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) {
        return Promise.resolve({ data: datos(), error: null }).then(ok, ko);
      },
    };
    return q;
  }
  return { from, tablas };
}

const contrato = (o: Fila = {}): Fila => ({
  id: "c1",
  company_id: "co",
  status: "signed",
  service_start_date: null,
  ...o,
});
const inst = (id: string, status: string): Fila => ({
  id,
  contract_id: "c1",
  company_id: "co",
  kind: "normal",
  status,
  deleted_at: null,
});

const cerrar = (db: unknown, o: Partial<Parameters<typeof escribirInicioAlCerrarInstalacion>[1]> = {}) =>
  escribirInicioAlCerrarInstalacion(db, {
    contractId: "c1",
    companyId: "co",
    installationId: "i1",
    startIso: "2026-12-03",
    activarYa: true,
    varias: false,
    ...o,
  });

beforeEach(() => programar.mockClear());

describe("cierre de instalación: fecha de inicio y activación", () => {
  it("contrato firmado y fecha de hoy → activa (lo de siempre)", async () => {
    const db = bd({ contracts: [contrato()], installations: [inst("i1", "completed")] });
    expect(await cerrar(db)).toEqual({ escrito: true, activado: true });
    expect(db.tablas.contracts![0]).toMatchObject({ status: "active", service_start_date: "2026-12-03" });
  });

  it("I2: contrato en pending_data → escribe la fecha SIN activar", async () => {
    const db = bd({ contracts: [contrato({ status: "pending_data" })], installations: [inst("i1", "completed")] });
    expect(await cerrar(db)).toEqual({ escrito: true, activado: false });
    expect(db.tablas.contracts![0]).toMatchObject({ status: "pending_data", service_start_date: "2026-12-03" });
  });

  it("fecha futura → solo la fecha, se queda firmado (lo activa el cron)", async () => {
    const db = bd({ contracts: [contrato()], installations: [inst("i1", "completed")] });
    expect(await cerrar(db, { startIso: "2027-01-01", activarYa: false })).toEqual({ escrito: true, activado: false });
    expect(db.tablas.contracts![0]).toMatchObject({ status: "signed", service_start_date: "2027-01-01" });
  });

  it("contrato de siempre con una segunda instalación: mueve la fecha como hoy", async () => {
    const db = bd({
      contracts: [contrato({ status: "active", service_start_date: "2026-11-01" })],
      installations: [inst("i0", "completed"), inst("i1", "completed")],
    });
    expect(await cerrar(db)).toEqual({ escrito: true, activado: true });
    expect(db.tablas.contracts![0]!.service_start_date).toBe("2026-12-03");
  });

  it("I3: varias instalaciones cerradas a la vez → la primera gana y activa, la otra no toca nada", async () => {
    // Las dos ya están completadas cuando se decide (la carrera de antes).
    const db = bd({ contracts: [contrato()], installations: [inst("i1", "completed"), inst("i2", "completed")] });
    const a = await cerrar(db, { varias: true, installationId: "i1" });
    const b = await cerrar(db, { varias: true, installationId: "i2", startIso: "2026-12-04" });
    expect(a).toEqual({ escrito: true, activado: true });
    expect(b).toEqual({ escrito: false, activado: false });
    expect(db.tablas.contracts![0]).toMatchObject({ status: "active", service_start_date: "2026-12-03" });
  });

  it("varias: fecha ya puesta por otra vía y ninguna otra completada → lo de siempre", async () => {
    const db = bd({
      contracts: [contrato({ service_start_date: "2026-10-01" })],
      installations: [inst("i1", "completed"), inst("i2", "scheduled")],
    });
    expect(await cerrar(db, { varias: true })).toEqual({ escrito: true, activado: true });
    expect(db.tablas.contracts![0]!.service_start_date).toBe("2026-12-03");
  });
});

describe("I2: promover pending_data → signed con la instalación ya cerrada", () => {
  const activar = (db: unknown) =>
    activarContratoSiYaInstalado(db, { contractId: "c1", companyId: "co", hoyIso: "2026-12-03", actorUserId: "u" });

  it("instalación completada y fecha ya llegada → activa y programa", async () => {
    const db = bd({
      contracts: [contrato({ service_start_date: "2026-11-20" })],
      installations: [inst("i1", "completed")],
      events: [],
    });
    expect(await activar(db)).toBe(true);
    expect(db.tablas.contracts![0]!.status).toBe("active");
    expect(programar).toHaveBeenCalledWith("c1");
    expect(db.tablas.events).toHaveLength(1);
  });

  it("fecha futura → no hace nada (lo activa el cron)", async () => {
    const db = bd({ contracts: [contrato({ service_start_date: "2026-12-10" })], installations: [inst("i1", "completed")] });
    expect(await activar(db)).toBe(false);
    expect(db.tablas.contracts![0]!.status).toBe("signed");
    expect(programar).not.toHaveBeenCalled();
  });

  it("sin instalación completada o sin fecha → no hace nada", async () => {
    const sinInst = bd({ contracts: [contrato({ service_start_date: "2026-11-20" })], installations: [inst("i1", "scheduled")] });
    expect(await activar(sinInst)).toBe(false);
    const sinFecha = bd({ contracts: [contrato()], installations: [inst("i1", "completed")] });
    expect(await activar(sinFecha)).toBe(false);
  });

  it("si ya está activo no repite la programación", async () => {
    const db = bd({
      contracts: [contrato({ status: "active", service_start_date: "2026-11-20" })],
      installations: [inst("i1", "completed")],
    });
    expect(await activar(db)).toBe(false);
    expect(programar).not.toHaveBeenCalled();
  });
});
