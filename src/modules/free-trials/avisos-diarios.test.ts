import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enviados: Array<Record<string, unknown>> = [];
vi.mock("@/modules/notifications/notifier", () => ({
  notify: vi.fn(async (n: Record<string, unknown>) => {
    enviados.push({ via: "notify", ...n });
  }),
  notifyByRoles: vi.fn(async (companyId: string, roles: string[], n: Record<string, unknown>) => {
    enviados.push({ via: "roles", roles, ...n });
  }),
}));
vi.mock("./instalacion-prueba", () => ({ nombreDePrueba: async () => "Ana Ruiz" }));

import { avisosDiariosPruebas } from "./avisos-diarios";

function adminFalso(tablas: Record<string, unknown[]>) {
  return {
    from(tabla: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "eq", "gt", "is", "order", "range", "not", "gte", "lt", "limit"]) {
        q[m] = () => q;
      }
      q.then = (ok: (v: unknown) => unknown) => ok({ data: tablas[tabla] ?? [], error: null });
      return q;
    },
  };
}

const prueba = {
  id: "t1",
  company_id: "e1",
  reference_code: "PG-1",
  status: "expired",
  installed_at: "2026-11-26T09:00:00.000Z",
  duration_days: 7,
  scheduled_at: null,
  lead_id: "l1",
  customer_id: null,
  created_by: "u9",
  assigned_installer_user_id: "u5",
};
const ahora = new Date("2026-12-10T08:00:00.000Z");

beforeEach(() => {
  enviados.length = 0;
});

describe("avisos de pruebas gratuitas: una vez por hito", () => {
  it("terminada sin decidir: al comercial dueño del lead y al admin", async () => {
    const r = await avisosDiariosPruebas(
      adminFalso({ free_trials: [prueba], leads: [{ id: "l1", assigned_user_id: "u1" }], notifications: [] }),
      ["e1"],
      ahora,
    );
    expect(r.sin_decidir).toBe(1);
    expect(enviados.map((e) => e.via)).toEqual(["notify", "roles"]);
    expect(enviados[0]).toMatchObject({ recipient_user_id: "u1", kind: "free_trial.pending_decision" });
  });

  it("al día siguiente no se repite (antes: cada día)", async () => {
    const r = await avisosDiariosPruebas(
      adminFalso({
        free_trials: [prueba],
        leads: [{ id: "l1", assigned_user_id: "u1" }],
        notifications: [{ kind: "free_trial.pending_decision", subject_id: "t1" }],
      }),
      ["e1"],
      ahora,
    );
    expect(r.sin_decidir).toBe(0);
    expect(r.ya_avisados).toBe(1);
    expect(enviados).toHaveLength(0);
  });

  it("contrato sin firmar: una sola vez por contrato", async () => {
    const contrato = {
      id: "c1",
      company_id: "e1",
      reference_code: "CT-1",
      assigned_user_id: "u1",
      created_by: null,
      customer_snapshot: { first_name: "Ana", last_name: "Ruiz" },
    };
    const r1 = await avisosDiariosPruebas(adminFalso({ contracts: [contrato], notifications: [] }), ["e1"], ahora);
    expect(r1.contrato_sin_firmar).toBe(1);
    enviados.length = 0;
    const r2 = await avisosDiariosPruebas(
      adminFalso({ contracts: [contrato], notifications: [{ kind: "contract.unsigned_from_trial", subject_id: "c1" }] }),
      ["e1"],
      ahora,
    );
    expect(r2.contrato_sin_firmar).toBe(0);
    expect(enviados).toHaveLength(0);
  });

  it("bienvenida: no se manda si la instaló el propio comercial", async () => {
    const instalada = { ...prueba, status: "installed", installed_at: "2026-12-09T09:00:00.000Z", assigned_installer_user_id: "u1" };
    const r = await avisosDiariosPruebas(
      adminFalso({ free_trials: [instalada], leads: [{ id: "l1", assigned_user_id: "u1" }], notifications: [] }),
      ["e1"],
      ahora,
    );
    expect(r.bienvenida).toBe(0);
    expect(enviados).toHaveLength(0);
  });
});
