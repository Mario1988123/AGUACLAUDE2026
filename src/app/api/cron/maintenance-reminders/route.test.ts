import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Cron de avisos de mantenimiento (Mario 2026-12-05): la petición de
 * confirmación de 14 días sale también a las visitas «Por confirmar»
 * (preprogrammed) con técnico, con ventana desde pasado mañana, y marca
 * `customer_reminder_sent_at` (sin duplicar). La víspera, solo confirmadas.
 */

type Op = { metodo: string; args: unknown[] };
type Consulta = { tabla: string; ops: Op[] };
let consultas: Consulta[] = [];
let visitas14d: unknown[] = [];

function fakeDb() {
  return {
    from(tabla: string) {
      const c: Consulta = { tabla, ops: [] };
      consultas.push(c);
      const cadena: Record<string, unknown> = {};
      for (const m of ["select", "update", "insert", "eq", "is", "in", "gte", "lte", "lt", "order", "limit"]) {
        cadena[m] = (...args: unknown[]) => {
          c.ops.push({ metodo: m, args });
          return cadena;
        };
      }
      cadena.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        const esPeticion14d =
          tabla === "maintenance_jobs" &&
          c.ops.some((o) => o.metodo === "is" && o.args[0] === "customer_reminder_sent_at");
        const r = esPeticion14d ? { data: visitas14d, error: null } : { data: [], error: null };
        return Promise.resolve(r).then(ok, ko);
      };
      return cadena;
    },
  };
}

const enviar = vi.fn(async () => ({ ok: true }));
const avisarOficina = vi.fn(async () => undefined);

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/shared/lib/auth/cron", () => ({ verifyCronAuth: () => null }));
vi.mock("@/shared/lib/auth/module-guard", () => ({ companiesWithModuleDisabled: async () => new Set<string>() }));
vi.mock("@/modules/maintenance/enviar-recordatorio", () => ({
  sendMaintenanceReminder: (...a: unknown[]) => enviar(...(a as [])),
}));
vi.mock("@/shared/lib/cron/telemetry", () => ({
  startCronRun: async () => ({ error: () => undefined, finish: async () => undefined }),
}));
vi.mock("@/modules/notifications/notifier", () => ({
  notifyByRoles: (...a: unknown[]) => avisarOficina(...(a as [])),
}));
vi.mock("@/shared/lib/empresas/en-servicio", () => ({
  MOTIVO_SIN_EMPRESAS: "sin empresas",
  empresasEnServicio: async () => ({ ids: ["co-1"] }),
  idsParaFiltro: () => ["co-1"],
}));

function visita(id: string, status: string, tecnico: string | null, scheduledAt = "2026-12-12T09:00:00Z") {
  return {
    id,
    company_id: "co-1",
    customer_id: `cli-${id}`,
    status,
    scheduled_at: scheduledAt,
    technician_user_id: tecnico,
    address_id: `dir-${id}`,
    customer_equipment_id: null,
  };
}

async function ejecutar() {
  const { GET } = await import("./route");
  return GET({ headers: new Headers() } as never);
}

describe("cron maintenance-reminders · petición de confirmación", () => {
  beforeEach(() => {
    consultas = [];
    enviar.mockClear();
    avisarOficina.mockClear();
  });

  it("pide scheduled y preprogrammed sin aviso enviado, desde pasado mañana", async () => {
    visitas14d = [];
    await ejecutar();
    const q = consultas.find(
      (c) => c.tabla === "maintenance_jobs" && c.ops.some((o) => o.metodo === "is" && o.args[0] === "customer_reminder_sent_at"),
    )!;
    const estados = q.ops.find((o) => o.metodo === "in" && o.args[0] === "status")?.args[1];
    expect(estados).toEqual(["scheduled", "preprogrammed"]);
    expect(q.ops.some((o) => o.metodo === "gte" && o.args[0] === "scheduled_at")).toBe(true);
    // La víspera sigue solo para confirmadas.
    const vispera = consultas.find(
      (c) => c.tabla === "maintenance_jobs" && c.ops.some((o) => o.metodo === "is" && o.args[0] === "customer_day_before_sent_at"),
    )!;
    expect(vispera.ops.some((o) => o.metodo === "eq" && o.args[0] === "status" && o.args[1] === "scheduled")).toBe(true);
  });

  it("una visita «Por confirmar» con técnico recibe el correo y queda marcada", async () => {
    visitas14d = [visita("a", "preprogrammed", "tec-1")];
    await ejecutar();
    expect(enviar).toHaveBeenCalledTimes(1);
    expect((enviar.mock.calls[0] as unknown[])[2]).toBe("maintenance_confirm_request");
    const marca = consultas.find(
      (c) => c.tabla === "maintenance_jobs" && c.ops.some((o) => o.metodo === "update"),
    )!;
    expect(marca.ops.find((o) => o.metodo === "update")?.args[0]).toHaveProperty("customer_reminder_sent_at");
    expect(marca.ops.find((o) => o.metodo === "in")?.args).toEqual(["id", ["a"]]);
  });

  it("agrupa por cliente + dirección + día: un solo correo para dos máquinas", async () => {
    const v1 = visita("a", "preprogrammed", "tec-1", "2026-12-12T09:00:00Z");
    const v2 = { ...visita("b", "scheduled", "tec-1", "2026-12-12T11:00:00Z"), customer_id: v1.customer_id, address_id: v1.address_id };
    visitas14d = [v1, v2];
    await ejecutar();
    expect(enviar).toHaveBeenCalledTimes(1);
    const marca = consultas.find((c) => c.tabla === "maintenance_jobs" && c.ops.some((o) => o.metodo === "update"))!;
    expect(marca.ops.find((o) => o.metodo === "in")?.args).toEqual(["id", ["a", "b"]]);
  });

  it("«Por confirmar» sin técnico: ni correo al cliente ni aviso a la oficina; confirmada sin técnico sí avisa", async () => {
    visitas14d = [visita("a", "preprogrammed", null), visita("b", "scheduled", null)];
    await ejecutar();
    expect(enviar).not.toHaveBeenCalled();
    expect(avisarOficina).toHaveBeenCalledTimes(1);
    expect((avisarOficina.mock.calls[0] as unknown[])[1]).toBeDefined();
    const aviso = (avisarOficina.mock.calls[0] as unknown[])[2] as { subject_id: string };
    expect(aviso.subject_id).toBe("b");
  });
});
