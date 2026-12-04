import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/notifications/notifier", () => ({ notifyByRoles: vi.fn(async () => undefined) }));

import { bdFalsa, filtro, type Op, type Respuesta } from "@/modules/gocardless/bd-falsa.test-util";
import { estadoMantIncluido, nDesdeMeses } from "@/modules/mant-incluido/logica";
import {
  finRenting,
  nHastaFinRenting,
  nuevoNEquipo,
  plazoRenting,
  tocaAvisoFinRenting,
  ultimoDiaRentingLegible,
  type ContratoRenting,
} from "./fin-renting";
import { aplicarFinRenting } from "./fin-renting-servidor";

const RENTING: ContratoRenting = {
  plan_type: "renting",
  status: "active",
  signed_at: "2025-12-20T10:00:00Z",
  duration_months: 48,
  financier_term_months: null,
  service_start_date: "2026-01-01",
  fecha_inicio_acordada: null,
  primera_cuota_mes_siguiente: false,
};

describe("fin del renting (Mario 2026-12-04)", () => {
  it("fin = inicio contractual + plazo (el de la financiera manda)", () => {
    expect(finRenting(RENTING)).toBe("2030-01-01");
    expect(ultimoDiaRentingLegible("2030-01-01")).toBe("31/12/2029");
    expect(plazoRenting({ duration_months: 48, financier_term_months: 36 })).toBe(36);
    expect(finRenting({ ...RENTING, financier_term_months: 36 })).toBe("2029-01-01");
  });

  it("con «1ª cuota el mes siguiente» empieza el día 1 del mes siguiente", () => {
    expect(finRenting({ ...RENTING, service_start_date: "2026-01-20", primera_cuota_mes_siguiente: true })).toBe("2030-02-01");
  });

  it("sin firmar, cancelado, sin inicio o sin plazo → no hay fin", () => {
    expect(finRenting({ ...RENTING, signed_at: null })).toBeNull();
    expect(finRenting({ ...RENTING, status: "cancelled" })).toBeNull();
    expect(finRenting({ ...RENTING, plan_type: "rental" })).toBeNull();
    expect(finRenting({ ...RENTING, service_start_date: null })).toBeNull();
    expect(finRenting({ ...RENTING, duration_months: null })).toBeNull();
    // Sin instalar, vale la fecha acordada.
    expect(finRenting({ ...RENTING, service_start_date: null, fecha_inicio_acordada: "2026-03-15" })).toBe("2030-03-15");
  });

  it("N = aniversarios de la instalación antes del fin (coincide con M/12 − 1)", () => {
    expect(nHastaFinRenting("2026-01-01", "2030-01-01")).toBe(3);
    expect(nHastaFinRenting("2026-01-01", "2030-01-01")).toBe(nDesdeMeses(48));
    expect(nHastaFinRenting("2026-01-10", "2030-01-01")).toBe(3);
    // Instalado antes del inicio contractual: el aniversario de 2029-12 aún cae dentro.
    expect(nHastaFinRenting("2025-12-28", "2030-01-01")).toBe(4);
    expect(nHastaFinRenting("2026-06-01", "2027-01-01")).toBe(0);
    expect(nHastaFinRenting(null, "2030-01-01")).toBeNull();
  });

  it("enganchado a «EMPEZAR A PAGAR»: la visita anterior al fin es gratis y la posterior se cobra", () => {
    const n = nHastaFinRenting("2026-01-10", "2030-01-01")!;
    const base = { modalidad: "renting" as const, activo: true, n, installedAt: "2026-01-10", hoy: "2029-06-01" };
    expect(estadoMantIncluido({ ...base, fechaVisita: "2029-01-10" }).seCobra).toBe(false);
    expect(estadoMantIncluido({ ...base, fechaVisita: "2030-01-10" }).seCobra).toBe(true);
  });

  it("solo se escribe N si no hay dato o vino del renting; nunca en una máquina sin mantenimiento incluido", () => {
    expect(nuevoNEquipo({ mant_incluidos_n: null, mant_incluido_origen: null }, 3)).toBe(3);
    expect(nuevoNEquipo({ mant_incluidos_n: 2, mant_incluido_origen: "renting" }, 3)).toBe(3);
    expect(nuevoNEquipo({ mant_incluidos_n: 3, mant_incluido_origen: "renting" }, 3)).toBeNull();
    expect(nuevoNEquipo({ mant_incluidos_n: 5, mant_incluido_origen: "manual" }, 3)).toBeNull();
    expect(nuevoNEquipo({ mant_incluidos_n: null, mant_incluido_origen: null, mant_incluido_contrato: false }, 3)).toBeNull();
    expect(nuevoNEquipo({ mant_incluidos_n: null, mant_incluido_origen: null }, null)).toBeNull();
  });

  it("aviso a la oficina entre 60 y 0 días antes del fin", () => {
    expect(tocaAvisoFinRenting(RENTING, "2029-11-02")).toBe(true);
    expect(tocaAvisoFinRenting(RENTING, "2029-11-01")).toBe(false);
    expect(tocaAvisoFinRenting(RENTING, "2030-01-01")).toBe(true);
    expect(tocaAvisoFinRenting(RENTING, "2030-01-02")).toBe(false);
  });
});

describe("aplicarFinRenting", () => {
  const CONTRATO = {
    id: "k1",
    company_id: "e1",
    customer_id: "cli1",
    reference_code: "C-2026-0006",
    ...RENTING,
    maintenance_included: true,
  };
  const responder = (op: Op): Respuesta => {
    if (op.tabla === "contracts") return { data: [CONTRATO] };
    if (op.tabla === "installations") return { data: [{ id: "i1", contract_id: "k1" }] };
    if (op.tabla === "contract_items") return { data: [] };
    if (op.tabla === "customer_equipment" && op.tipo === "select")
      return {
        data: [
          { id: "eq1", company_id: "e1", installed_at: "2026-01-10", installation_id: "i1", contract_item_id: null, mant_incluidos_n: null, mant_incluido_origen: null, mant_incluido_contrato: null },
          { id: "eq2", company_id: "e1", installed_at: "2026-01-10", installation_id: "i1", contract_item_id: null, mant_incluidos_n: 6, mant_incluido_origen: "manual", mant_incluido_contrato: null },
        ],
      };
    if (op.tabla === "customer_equipment" && op.tipo === "update") return { data: [{ id: "eq1" }] };
    if (op.tabla === "notifications") return { data: [] };
    if (op.tabla === "customers") return { data: [{ id: "cli1", party_kind: "individual", first_name: "Ana", last_name: "Pérez" }] };
    return { data: null };
  };

  it("pone N al equipo sin dato (con company_id y guarda) y respeta el N puesto a mano", async () => {
    const { db, ops } = bdFalsa(responder);
    const r = await aplicarFinRenting(db, ["e1"], new Date("2027-03-01T10:00:00Z"));
    expect(r).toMatchObject({ contratos: 1, equipos_actualizados: 1, avisados: 0 });
    const upd = ops.filter((o) => o.tabla === "customer_equipment" && o.tipo === "update");
    expect(upd).toHaveLength(1);
    expect(upd[0]!.datos).toMatchObject({ mant_incluidos_n: 3, mant_incluido_origen: "renting" });
    expect(filtro(upd[0]!, "eq", "id")).toBe("eq1");
    expect(filtro(upd[0]!, "eq", "company_id")).toBe("e1");
    expect(filtro(upd[0]!, "is", "mant_incluidos_n")).toBeNull();
    expect(filtro(ops.find((o) => o.tabla === "contracts")!, "in", "company_id")).toEqual(["e1"]);
  });

  it("avisa a la oficina 60 días antes, una sola vez", async () => {
    const { notifyByRoles } = await import("@/modules/notifications/notifier");
    const n = vi.mocked(notifyByRoles);
    n.mockClear();
    const { db } = bdFalsa(responder);
    const r = await aplicarFinRenting(db, ["e1"], new Date("2029-12-01T10:00:00Z"));
    expect(r.avisados).toBe(1);
    expect(n).toHaveBeenCalledTimes(1);
    expect(n.mock.calls[0]![0]).toBe("e1");
    expect(n.mock.calls[0]![2]).toMatchObject({
      kind: "contract.renting_ending",
      subject_id: "k1",
      action_url: "/mantenimientos/empiezan-a-pagar",
    });
    expect(String(n.mock.calls[0]![2].body)).toMatch(/31\/12\/2029/);

    n.mockClear();
    const ya = bdFalsa((op) => (op.tabla === "notifications" ? { data: [{ subject_id: "k1" }] } : responder(op)));
    const r2 = await aplicarFinRenting(ya.db, ["e1"], new Date("2029-12-01T10:00:00Z"));
    expect(r2).toMatchObject({ avisados: 0, ya_avisados: 1 });
    expect(n).not.toHaveBeenCalled();
  });

  it("sin mantenimiento incluido (ni en el contrato ni en sus líneas): no toca nada", async () => {
    const { db, ops } = bdFalsa((op) =>
      op.tabla === "contracts" ? { data: [{ ...CONTRATO, maintenance_included: false }] } : op.tabla === "contract_items" ? { data: [] } : responder(op),
    );
    const r = await aplicarFinRenting(db, ["e1"], new Date("2029-12-01T10:00:00Z"));
    expect(r).toMatchObject({ contratos: 0, equipos_actualizados: 0, avisados: 0 });
    expect(ops.some((o) => o.tipo === "update")).toBe(false);
  });
});
