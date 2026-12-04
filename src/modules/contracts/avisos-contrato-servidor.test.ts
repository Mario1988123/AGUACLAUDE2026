import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const enviados: Array<Record<string, unknown>> = [];
vi.mock("@/modules/notifications/notifier", () => ({
  notify: vi.fn(async (n: Record<string, unknown>) => {
    enviados.push({ via: "notify", ...n });
  }),
  notifyByRoles: vi.fn(async (companyId: string, roles: string[], n: Record<string, unknown>) => {
    enviados.push({ via: "roles", company_id: companyId, roles, ...n });
  }),
}));

import { avisarFinPermanencia, avisarImpagosEnMano } from "./avisos-contrato-servidor";

/** Cliente admin falso: cada tabla devuelve sus filas, ignorando filtros. */
function adminFalso(tablas: Record<string, unknown[]>) {
  return {
    from(tabla: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "eq", "gt", "is", "order", "range", "not", "gte", "lt"]) {
        q[m] = () => q;
      }
      q.then = (ok: (v: unknown) => unknown) => ok({ data: tablas[tabla] ?? [], error: null });
      return q;
    },
  };
}

const ahora = new Date("2026-12-16T08:00:00.000Z");
const contrato = {
  id: "c1",
  company_id: "e1",
  customer_id: "cli1",
  status: "active",
  permanence_months: 24,
  service_start_date: "2025-01-15",
  fecha_inicio_acordada: null,
  reference_code: "CT-1",
};
const cliente = { id: "cli1", assigned_user_id: "u1", party_kind: "individual", first_name: "Ana", last_name: "Ruiz" };

beforeEach(() => {
  enviados.length = 0;
});

describe("aviso de fin de permanencia", () => {
  it("avisa al comercial dueño una vez", async () => {
    const admin = adminFalso({
      contracts: [contrato],
      notifications: [],
      customers: [cliente],
      user_profiles: [{ user_id: "u1" }],
    });
    const r = await avisarFinPermanencia(admin, ["e1"], ahora);
    expect(r.avisados).toBe(1);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toMatchObject({ via: "notify", recipient_user_id: "u1", subject_id: "c1" });
  });

  it("no repite si ya hay aviso de ese contrato", async () => {
    const admin = adminFalso({
      contracts: [contrato],
      notifications: [{ subject_id: "c1" }],
      customers: [cliente],
      user_profiles: [{ user_id: "u1" }],
    });
    const r = await avisarFinPermanencia(admin, ["e1"], ahora);
    expect(r).toMatchObject({ avisados: 0, ya_avisados: 1 });
    expect(enviados).toHaveLength(0);
  });

  it("sin comercial activo, va a administración", async () => {
    const admin = adminFalso({
      contracts: [contrato],
      notifications: [],
      customers: [cliente],
      user_profiles: [],
    });
    const r = await avisarFinPermanencia(admin, ["e1"], ahora);
    expect(r.al_admin).toBe(1);
    expect(enviados[0]).toMatchObject({ via: "roles", roles: ["company_admin"] });
  });
});

describe("aviso de cobros en mano vencidos", () => {
  const tablas = (avisos: unknown[]) => ({
    contract_payments: [
      { id: "p1", contract_id: "c1", company_id: "e1", method: "cash", moment: "on_installation", status: "pending", amount_cents: 5000, concept: "Instalación", cobrar_en_oficina: false, cobrar_en_oficina_at: null },
      { id: "p2", contract_id: "c1", company_id: "e1", method: "direct_debit", moment: "on_installation", status: "pending", amount_cents: 9000, concept: "Domiciliado", cobrar_en_oficina: false, cobrar_en_oficina_at: null },
    ],
    contracts: [{ id: "c1", company_id: "e1", customer_id: "cli1", status: "active", signed_at: "2026-11-01T10:00:00.000Z", reference_code: "CT-1", deleted_at: null }],
    installations: [{ contract_id: "c1", completed_at: "2026-12-01T10:00:00.000Z" }],
    customers: [cliente],
    notifications: avisos,
  });

  it("avisa a la oficina solo del pago en mano, no del domiciliado", async () => {
    const r = await avisarImpagosEnMano(adminFalso(tablas([])), ["e1"], ahora);
    expect(r).toMatchObject({ contratos: 1, pagos: 1 });
    expect(enviados[0]).toMatchObject({ via: "roles", subject_id: "c1" });
    expect(String(enviados[0]?.body)).toContain("efectivo");
    expect(String(enviados[0]?.body)).not.toContain("90");
  });

  it("como mucho una vez por semana", async () => {
    const r = await avisarImpagosEnMano(
      adminFalso(tablas([{ subject_id: "c1", created_at: "2026-12-12T08:00:00.000Z" }])),
      ["e1"],
      ahora,
    );
    expect(r).toMatchObject({ contratos: 0, omitidos_semana: 1 });
    expect(enviados).toHaveLength(0);
  });
});
